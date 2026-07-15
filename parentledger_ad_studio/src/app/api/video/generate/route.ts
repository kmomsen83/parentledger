import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError, rateLimit } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/session";
import {
  collectVeoCostWarnings,
  estimateBatchCostUsd,
} from "@/lib/video/cost";
import {
  enqueueSceneVideoGeneration,
  planAiScenesForProject,
  pollAndFinalizeVideoJob,
  startProjectAiVideoPipeline,
} from "@/lib/video/pipeline";
import { getVideoGenerationProvider } from "@/lib/video";
import { rewriteScenePrompt, PROMPT_REWRITE_ACTIONS, SCENE_PRESETS, VIDEO_STYLES } from "@/lib/video/prompts";
import { shouldMockVeo, getEnv } from "@/lib/env";
import { getTTSProvider } from "@/lib/tts";
import { getStorageProvider, storagePaths } from "@/lib/storage";
import { randomUUID } from "node:crypto";
import { segmentCaptions } from "@/lib/duration";

const startSchema = z.object({
  projectId: z.string().min(1),
  videoStyle: z
    .enum([
      "DOCUMENTARY",
      "TIKTOK_CREATOR",
      "UGC",
      "CINEMATIC",
      "LIFESTYLE",
      "REAL_PARENT",
      "MINIMALIST",
      "MODERN",
      "EDUCATIONAL",
    ])
    .optional(),
  includeVoiceover: z.boolean().optional().default(true),
  confirmCost: z.boolean().optional().default(false),
});

/** POST — Generate Ad: scene prompts + Veo clips (+ optional voiceover kickoff) */
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("generateScripts");
    if (!rateLimit(`veo:${user.id}`, 20, 60 * 60_000)) {
      throw new AppError("Too many Veo requests", 429);
    }
    const body = startSchema.parse(await req.json());
    const project = await prisma.adProject.findFirst({
      where: { id: body.projectId, deletedAt: null },
    });
    if (!project) throw new AppError("Project not found", 404);
    if (!project.voiceoverScript) {
      throw new AppError("Select a concept / script before generating AI video", 400);
    }

    // Cost estimate from planned scene durations (without writing yet)
    const { buildScenePromptsFromScript } = await import("@/lib/video/prompts");
    const drafts = buildScenePromptsFromScript({
      hook: project.hook || "",
      script: project.voiceoverScript,
      painPoint: project.painPoint,
      videoStyle: body.videoStyle || project.videoStyle,
      durationSeconds: project.durationSeconds,
    });
    const durations = drafts.map((d) => d.durationSeconds);
    const estimatedCostUsd = shouldMockVeo() ? 0 : estimateBatchCostUsd(durations);
    const warnings = collectVeoCostWarnings({
      clipCount: drafts.length,
      durations,
      resolution: "1080x1920",
    });

    if (!body.confirmCost && warnings.some((w) => w.severity === "WARNING") && !shouldMockVeo()) {
      return jsonOk({
        requiresConfirmation: true,
        estimatedCostUsd,
        warnings,
        clipCount: drafts.length,
        mock: shouldMockVeo(),
      });
    }

    const pipeline = await startProjectAiVideoPipeline({
      projectId: project.id,
      userId: user.id,
      videoStyle: body.videoStyle,
    });

    let voiceover = null;
    if (body.includeVoiceover && project.voiceoverScript) {
      try {
        const tts = getTTSProvider();
        const brand = await prisma.brandSettings.findFirst();
        const result = await tts.generate({
          text: project.voiceoverScript,
          voiceId: brand?.defaultVoiceId || getEnv().ELEVENLABS_VOICE_ID,
          modelId: getEnv().ELEVENLABS_MODEL_ID,
        });
        const storage = getStorageProvider();
        const voiceoverId = randomUUID();
        const key = storagePaths.voiceover(user.id, project.id, voiceoverId);
        const uploaded = await storage.uploadFile(
          key,
          result.audioBuffer,
          result.contentType,
        );
        const version =
          ((
            await prisma.voiceover.findFirst({
              where: { projectId: project.id },
              orderBy: { version: "desc" },
            })
          )?.version || 0) + 1;
        await prisma.voiceover.updateMany({
          where: { projectId: project.id, isActive: true },
          data: { isActive: false },
        });
        voiceover = await prisma.voiceover.create({
          data: {
            id: voiceoverId,
            projectId: project.id,
            userId: user.id,
            version,
            text: project.voiceoverScript,
            voiceId: brand?.defaultVoiceId || getEnv().ELEVENLABS_VOICE_ID,
            modelId: getEnv().ELEVENLABS_MODEL_ID,
            storageKey: uploaded.objectPath,
            objectPath: uploaded.objectPath,
            storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
            bucketName: uploaded.bucketName,
            durationMs: result.durationMs,
            durationSeconds: result.durationMs / 1000,
            mimeType: result.contentType,
            sizeBytes: result.audioBuffer.byteLength,
            estimatedCost: result.estimatedCost,
            mock: result.mock,
            isActive: true,
          },
        });
        const captions = segmentCaptions(project.voiceoverScript, result.durationMs);
        await prisma.captionSegment.deleteMany({ where: { projectId: project.id } });
        await prisma.captionSegment.createMany({
          data: captions.map((c, index) => ({
            projectId: project.id,
            orderIndex: index,
            text: c.text,
            startMs: c.startMs,
            endMs: c.endMs,
            emphasisWords: c.emphasisWords,
          })),
        });
      } catch {
        // Voiceover failure should not block Veo pipeline
      }
    }

    return jsonOk({
      ok: true,
      estimatedCostUsd,
      warnings,
      mock: pipeline.mock,
      model: pipeline.model,
      jobs: pipeline.jobs,
      scenes: pipeline.scenes,
      voiceover,
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** GET — list jobs / presets / usage / poll */
export async function GET(req: NextRequest) {
  try {
    await requirePermission("viewProjects");
    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get("projectId");
    const jobId = searchParams.get("jobId");
    const meta = searchParams.get("meta");

    if (meta === "1") {
      const usage = await prisma.veoUsageMonth.findUnique({
        where: {
          yearMonth: `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, "0")}`,
        },
      });
      return jsonOk({
        styles: VIDEO_STYLES,
        presets: SCENE_PRESETS,
        rewriteActions: PROMPT_REWRITE_ACTIONS,
        mock: shouldMockVeo(),
        model: getEnv().GOOGLE_VEO_MODEL,
        usage,
        provider: getVideoGenerationProvider().name,
      });
    }

    if (jobId) {
      const updated = await pollAndFinalizeVideoJob(jobId);
      return jsonOk({ job: updated });
    }

    if (!projectId) throw new AppError("projectId required");
    const jobs = await prisma.videoGenerationJob.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
    });
    // advance non-terminal jobs
    const live = [];
    for (const job of jobs) {
      if (["READY", "FAILED", "CANCELED"].includes(job.status)) {
        live.push(job);
      } else {
        live.push((await pollAndFinalizeVideoJob(job.id)) || job);
      }
    }
    return jsonOk({ jobs: live, mock: shouldMockVeo() });
  } catch (error) {
    return jsonError(error);
  }
}

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("cancel"),
    jobId: z.string(),
  }),
  z.object({
    action: z.literal("retry"),
    sceneId: z.string(),
    projectId: z.string(),
  }),
  z.object({
    action: z.literal("rewrite_prompt"),
    sceneId: z.string(),
    rewrite: z.enum(PROMPT_REWRITE_ACTIONS),
  }),
  z.object({
    action: z.literal("update_scene"),
    sceneId: z.string(),
    aiPrompt: z.string().optional(),
    orderIndex: z.number().int().optional(),
    playbackSpeed: z.number().positive().max(4).optional(),
    trimStartMs: z.number().int().nonnegative().optional(),
    trimEndMs: z.number().int().positive().nullable().optional(),
    freezeFrame: z.boolean().optional(),
    durationSeconds: z.number().positive().max(12).optional(),
  }),
  z.object({
    action: z.literal("reorder"),
    projectId: z.string(),
    sceneIds: z.array(z.string()).min(1),
  }),
  z.object({
    action: z.literal("duplicate"),
    sceneId: z.string(),
  }),
  z.object({
    action: z.literal("delete_scene"),
    sceneId: z.string(),
  }),
  z.object({
    action: z.literal("apply_preset"),
    sceneId: z.string(),
    presetId: z.string(),
  }),
  z.object({
    action: z.literal("plan_only"),
    projectId: z.string(),
  }),
]);

export async function PATCH(req: NextRequest) {
  try {
    const user = await requirePermission("editProjects");
    const body = patchSchema.parse(await req.json());

    if (body.action === "cancel") {
      const job = await prisma.videoGenerationJob.findUnique({ where: { id: body.jobId } });
      if (!job?.providerRequestId) throw new AppError("Job not found", 404);
      await getVideoGenerationProvider().cancelGeneration(job.providerRequestId);
      const updated = await prisma.videoGenerationJob.update({
        where: { id: job.id },
        data: { status: "CANCELED", canceledAt: new Date(), progress: 0 },
      });
      return jsonOk({ job: updated });
    }

    if (body.action === "retry") {
      const job = await enqueueSceneVideoGeneration({
        projectId: body.projectId,
        sceneId: body.sceneId,
        userId: user.id,
      });
      return jsonOk({ job });
    }

    if (body.action === "rewrite_prompt") {
      const scene = await prisma.scene.findUnique({ where: { id: body.sceneId } });
      if (!scene?.aiPrompt) throw new AppError("Scene prompt missing", 404);
      const next = rewriteScenePrompt(scene.aiPrompt, body.rewrite);
      const updated = await prisma.scene.update({
        where: { id: scene.id },
        data: { aiPrompt: next },
      });
      return jsonOk({ scene: updated });
    }

    if (body.action === "update_scene") {
      const data: Record<string, unknown> = {};
      if (body.aiPrompt !== undefined) data.aiPrompt = body.aiPrompt;
      if (body.orderIndex !== undefined) data.orderIndex = body.orderIndex;
      if (body.playbackSpeed !== undefined) data.playbackSpeed = body.playbackSpeed;
      if (body.trimStartMs !== undefined) data.trimStartMs = body.trimStartMs;
      if (body.trimEndMs !== undefined) data.trimEndMs = body.trimEndMs;
      if (body.freezeFrame !== undefined) data.freezeFrame = body.freezeFrame;
      if (body.durationSeconds !== undefined) {
        data.durationSeconds = body.durationSeconds;
        data.durationFrames = Math.round(body.durationSeconds * 30);
      }
      const updated = await prisma.scene.update({
        where: { id: body.sceneId },
        data,
      });
      return jsonOk({ scene: updated });
    }

    if (body.action === "reorder") {
      await prisma.$transaction(
        body.sceneIds.map((id, index) =>
          prisma.scene.update({ where: { id }, data: { orderIndex: index } }),
        ),
      );
      const scenes = await prisma.scene.findMany({
        where: { projectId: body.projectId },
        orderBy: { orderIndex: "asc" },
      });
      return jsonOk({ scenes });
    }

    if (body.action === "duplicate") {
      const scene = await prisma.scene.findUnique({ where: { id: body.sceneId } });
      if (!scene) throw new AppError("Scene not found", 404);
      const copy = await prisma.scene.create({
        data: {
          projectId: scene.projectId,
          orderIndex: scene.orderIndex + 1,
          type: scene.type,
          purpose: scene.purpose,
          startFrame: scene.startFrame,
          durationFrames: scene.durationFrames,
          durationSeconds: scene.durationSeconds,
          mediaAssetId: scene.mediaAssetId,
          aiPrompt: scene.aiPrompt,
          aiNegativePrompt: scene.aiNegativePrompt,
          headline: scene.headline,
          captionText: scene.captionText,
          deviceFrame: scene.deviceFrame,
          logoVisible: scene.logoVisible,
          usePlaceholder: scene.usePlaceholder,
        },
      });
      return jsonOk({ scene: copy });
    }

    if (body.action === "delete_scene") {
      await prisma.scene.delete({ where: { id: body.sceneId } });
      return jsonOk({ ok: true });
    }

    if (body.action === "apply_preset") {
      const preset = SCENE_PRESETS.find((p) => p.id === body.presetId);
      if (!preset) throw new AppError("Unknown preset", 404);
      const { stylePromptHints, VEO_QUALITY_SUFFIX, VEO_SAFETY_NEGATIVE } = await import(
        "@/lib/video/prompts"
      );
      const prompt = `${preset.base} ${stylePromptHints("REAL_PARENT")} ${VEO_QUALITY_SUFFIX}`;
      const updated = await prisma.scene.update({
        where: { id: body.sceneId },
        data: {
          purpose: preset.purpose,
          durationSeconds: preset.durationSeconds,
          durationFrames: Math.round(preset.durationSeconds * 30),
          aiPrompt: prompt,
          aiNegativePrompt: VEO_SAFETY_NEGATIVE,
          headline: preset.title,
        },
      });
      return jsonOk({ scene: updated });
    }

    if (body.action === "plan_only") {
      const scenes = await planAiScenesForProject(body.projectId);
      return jsonOk({ scenes });
    }

    throw new AppError("Unknown action");
  } catch (error) {
    return jsonError(error);
  }
}
