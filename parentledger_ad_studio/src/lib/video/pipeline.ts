import { prisma } from "@/lib/db";
import { getEnv, shouldMockVeo } from "@/lib/env";
import { getVideoGenerationProvider } from "@/lib/video";
import { estimateVeoCostUsd } from "@/lib/video/cost";
import { buildScenePromptsFromScript } from "@/lib/video/prompts";
import { getStorageProvider, storagePaths } from "@/lib/storage";
import { framesFromSeconds } from "@/lib/duration";
import { logger } from "@/lib/logger";
import type { VideoStyle } from "@prisma/client";

function yearMonth(d = new Date()) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

async function bumpUsage(seconds: number, cost: number) {
  const key = yearMonth();
  await prisma.veoUsageMonth.upsert({
    where: { yearMonth: key },
    create: {
      yearMonth: key,
      clipCount: 1,
      totalSeconds: seconds,
      estimatedCostUsd: cost,
    },
    update: {
      clipCount: { increment: 1 },
      totalSeconds: { increment: seconds },
      estimatedCostUsd: { increment: cost },
    },
  });
}

export async function planAiScenesForProject(projectId: string) {
  const project = await prisma.adProject.findFirst({
    where: { id: projectId, deletedAt: null },
  });
  if (!project) throw new Error("Project not found");

  const drafts = buildScenePromptsFromScript({
    hook: project.hook || "I needed one place for all of it.",
    script: project.voiceoverScript || "",
    painPoint: project.painPoint,
    videoStyle: project.videoStyle,
    durationSeconds: project.durationSeconds,
  });

  await prisma.scene.deleteMany({ where: { projectId } });

  let cursor = 0;
  const fps = 30;
  for (const draft of drafts) {
    const durationFrames = framesFromSeconds(draft.durationSeconds, fps);
    await prisma.scene.create({
      data: {
        projectId,
        orderIndex: draft.order - 1,
        type: draft.type,
        purpose: draft.purpose,
        startFrame: cursor,
        durationFrames,
        durationSeconds: draft.durationSeconds,
        headline: draft.purpose === "Hook" ? project.hook : draft.purpose,
        captionText: draft.purpose,
        cta: draft.type === "CTA" ? project.cta : null,
        deviceFrame: draft.deviceFrame,
        aiPrompt: draft.prompt,
        aiNegativePrompt: draft.negativePrompt,
        logoVisible: true,
      },
    });
    cursor += durationFrames;
  }

  return prisma.scene.findMany({
    where: { projectId },
    orderBy: { orderIndex: "asc" },
  });
}

export async function enqueueSceneVideoGeneration(input: {
  projectId: string;
  sceneId: string;
  userId: string;
}) {
  const scene = await prisma.scene.findFirst({
    where: { id: input.sceneId, projectId: input.projectId },
  });
  if (!scene?.aiPrompt) throw new Error("Scene is missing an AI prompt");

  const durationSeconds = scene.durationSeconds || scene.durationFrames / 30;
  const provider = getVideoGenerationProvider();
  const created = await provider.createVideoGeneration({
    prompt: scene.aiPrompt,
    negativePrompt: scene.aiNegativePrompt || undefined,
    durationSeconds,
    aspectRatio: "9:16",
    resolution: "1080x1920",
  });

  const job = await prisma.videoGenerationJob.create({
    data: {
      projectId: input.projectId,
      sceneId: scene.id,
      userId: input.userId,
      provider: shouldMockVeo() ? "MOCK" : "GOOGLE_VEO",
      status: "QUEUED",
      progress: 0.05,
      prompt: scene.aiPrompt,
      negativePrompt: scene.aiNegativePrompt,
      durationSeconds,
      providerRequestId: created.providerRequestId,
      providerModel: created.model,
      estimatedCostUsd: created.estimatedCostUsd || estimateVeoCostUsd(durationSeconds),
      startedAt: new Date(),
    },
  });

  return job;
}

export async function pollAndFinalizeVideoJob(jobId: string) {
  const job = await prisma.videoGenerationJob.findUnique({ where: { id: jobId } });
  if (!job || !job.providerRequestId) return null;
  if (["READY", "FAILED", "CANCELED"].includes(job.status)) return job;

  const provider = getVideoGenerationProvider();
  const status = await provider.getGenerationStatus(job.providerRequestId);

  if (status.status === "CANCELED") {
    return prisma.videoGenerationJob.update({
      where: { id: job.id },
      data: { status: "CANCELED", progress: 0, canceledAt: new Date() },
    });
  }

  if (status.status === "FAILED") {
    if (job.retryCount < 1) {
      // automatic single retry
      const retry = await provider.createVideoGeneration({
        prompt: job.prompt,
        negativePrompt: job.negativePrompt || undefined,
        durationSeconds: job.durationSeconds,
        aspectRatio: "9:16",
      });
      return prisma.videoGenerationJob.update({
        where: { id: job.id },
        data: {
          retryCount: job.retryCount + 1,
          providerRequestId: retry.providerRequestId,
          status: "QUEUED",
          progress: 0.05,
          errorMessage: status.errorMessage,
        },
      });
    }

    // fallback placeholder so render can continue
    if (job.sceneId) {
      await prisma.scene.update({
        where: { id: job.sceneId },
        data: { usePlaceholder: true },
      });
    }
    return prisma.videoGenerationJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        progress: 1,
        errorMessage: status.errorMessage || "Generation failed",
        completedAt: new Date(),
      },
    });
  }

  if (status.status !== "READY") {
    return prisma.videoGenerationJob.update({
      where: { id: job.id },
      data: {
        status: status.status === "QUEUED" ? "QUEUED" : status.status === "RENDERING_AI_VIDEO" ? "RENDERING_AI_VIDEO" : "GENERATING",
        progress: status.progress,
      },
    });
  }

  // READY → download + store
  await prisma.videoGenerationJob.update({
    where: { id: job.id },
    data: { status: "DOWNLOADING", progress: 0.92 },
  });

  try {
    const downloaded = await provider.downloadGeneratedVideo(
      job.providerRequestId,
      status.downloadUri,
    );
    await prisma.videoGenerationJob.update({
      where: { id: job.id },
      data: { status: "PROCESSING", progress: 0.96 },
    });

    const storage = getStorageProvider();
    const sceneKey = job.sceneId || job.id;
    const key = storagePaths.veo(
      job.userId,
      job.projectId,
      sceneKey,
      downloaded.extension,
    );
    const uploaded = await storage.uploadFile(key, downloaded.bytes, downloaded.mimeType);

    const asset = await prisma.mediaAsset.create({
      data: {
        userId: job.userId,
        filename: `veo-${job.id}${downloaded.extension}`,
        originalName: `veo-clip-${job.id}${downloaded.extension}`,
        mimeType: downloaded.mimeType,
        extension: downloaded.extension,
        sizeBytes: downloaded.bytes.byteLength,
        width: downloaded.width ?? 1080,
        height: downloaded.height ?? 1920,
        durationMs: downloaded.durationMs ?? Math.round(job.durationSeconds * 1000),
        durationSeconds: job.durationSeconds,
        storageKey: uploaded.objectPath,
        objectPath: uploaded.objectPath,
        storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
        bucketName: uploaded.bucketName,
        category: "OTHER",
        description: `AI video clip (${job.provider})`,
        redacted: true,
        tags: {
          create: [
            { tag: "veo" },
            { tag: shouldMockVeo() ? "mock" : "google-veo" },
            { tag: "ai-broll" },
          ],
        },
      },
    });

    if (job.sceneId) {
      await prisma.scene.update({
        where: { id: job.sceneId },
        data: {
          mediaAssetId: asset.id,
          // Mock bytes are not playable MP4s — Remotion uses a cinematic placeholder.
          usePlaceholder: shouldMockVeo(),
        },
      });
    }

    const cost = job.estimatedCostUsd ?? estimateVeoCostUsd(job.durationSeconds);
    if (!shouldMockVeo()) {
      await bumpUsage(job.durationSeconds, cost);
    }

    return prisma.videoGenerationJob.update({
      where: { id: job.id },
      data: {
        status: "READY",
        progress: 1,
        storageKey: uploaded.objectPath,
        objectPath: uploaded.objectPath,
        storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
        bucketName: uploaded.bucketName,
        mediaAssetId: asset.id,
        seed: status.seed,
        actualCostUsd: shouldMockVeo() ? 0 : cost,
        completedAt: new Date(),
        errorMessage: null,
      },
    });
  } catch (error) {
    logger.error("Veo download/store failed", {
      error: error instanceof Error ? error.message : "unknown",
      jobId: job.id,
    });
    if (job.sceneId) {
      await prisma.scene.update({
        where: { id: job.sceneId },
        data: { usePlaceholder: true },
      });
    }
    return prisma.videoGenerationJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        progress: 1,
        errorMessage: error instanceof Error ? error.message : "Download failed",
        completedAt: new Date(),
      },
    });
  }
}

export async function startProjectAiVideoPipeline(input: {
  projectId: string;
  userId: string;
  videoStyle?: VideoStyle;
}) {
  if (input.videoStyle) {
    await prisma.adProject.update({
      where: { id: input.projectId },
      data: { videoStyle: input.videoStyle, useAiVideo: true },
    });
  }

  const scenes = await planAiScenesForProject(input.projectId);
  const jobs = [];
  for (const scene of scenes) {
    if (!scene.aiPrompt) continue;
    // Screenshot scenes still get ambient AI b-roll behind device frame when prompt exists.
    jobs.push(
      await enqueueSceneVideoGeneration({
        projectId: input.projectId,
        sceneId: scene.id,
        userId: input.userId,
      }),
    );
  }
  return { scenes, jobs, mock: shouldMockVeo(), model: getEnv().GOOGLE_VEO_MODEL };
}
