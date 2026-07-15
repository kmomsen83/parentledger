import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError, rateLimit } from "@/lib/api";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { getTTSProvider } from "@/lib/tts";
import { getStorageProvider, storagePaths } from "@/lib/storage";
import { requirePermission, requireSessionUser } from "@/lib/session";
import { getOrgBrandSettings } from "@/lib/brand";
import { segmentCaptions } from "@/lib/duration";
import { randomUUID } from "node:crypto";

const schema = z.object({
  projectId: z.string(),
  text: z.string().min(1),
  voiceId: z.string().optional(),
  modelId: z.string().optional(),
  stability: z.number().min(0).max(1).optional(),
  similarity: z.number().min(0).max(1).optional(),
  style: z.number().min(0).max(1).optional(),
  speakerBoost: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("generateVoiceovers");
    if (!rateLimit(`tts:${user.id}`, 15)) throw new AppError("Rate limit exceeded", 429);
    const body = schema.parse(await req.json());
    const env = getEnv();

    const project = await prisma.adProject.findFirst({
      where: { id: body.projectId, deletedAt: null },
      include: { voiceovers: true },
    });
    if (!project) throw new AppError("Project not found", 404);

    const brand = await getOrgBrandSettings();
    const voiceId = body.voiceId || brand?.defaultVoiceId || env.ELEVENLABS_VOICE_ID;
    const modelId = body.modelId || env.ELEVENLABS_MODEL_ID;

    const tts = getTTSProvider();
    const result = await tts.generate({
      text: body.text,
      voiceId,
      modelId,
      stability: body.stability,
      similarity: body.similarity,
      style: body.style,
      speakerBoost: body.speakerBoost,
    });

    const storage = getStorageProvider();
    const voiceoverId = randomUUID();
    const storageKey = storagePaths.voiceover(user.id, project.id, voiceoverId);
    const uploaded = await storage.uploadFile(
      storageKey,
      result.audioBuffer,
      result.contentType,
    );

    await prisma.voiceover.updateMany({
      where: { projectId: project.id },
      data: { isActive: false },
    });

    const voiceover = await prisma.voiceover.create({
      data: {
        id: voiceoverId,
        projectId: project.id,
        userId: user.id,
        version: project.voiceovers.length + 1,
        text: body.text,
        voiceId,
        modelId,
        storageKey: uploaded.objectPath,
        objectPath: uploaded.objectPath,
        storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
        bucketName: uploaded.bucketName,
        durationMs: result.durationMs,
        durationSeconds: result.durationMs / 1000,
        mimeType: result.contentType,
        sizeBytes: result.audioBuffer.byteLength,
        estimatedCost: result.estimatedCost,
        isActive: true,
        mock: result.mock,
      },
    });

    const captions = segmentCaptions(body.text, result.durationMs);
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

    // Adjust scene durations to match voiceover when possible
    const scenes = await prisma.scene.findMany({
      where: { projectId: project.id },
      orderBy: { orderIndex: "asc" },
    });
    if (scenes.length > 0) {
      const totalFrames = Math.round((result.durationMs / 1000) * 30);
      const base = Math.floor(totalFrames / scenes.length);
      let rem = totalFrames - base * scenes.length;
      let start = 0;
      for (const scene of scenes) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        const durationFrames = Math.max(15, base + extra);
        await prisma.scene.update({
          where: { id: scene.id },
          data: { startFrame: start, durationFrames },
        });
        start += durationFrames;
      }
    }

    return jsonOk({
      voiceover: {
        ...voiceover,
        url: await storage.createSignedDownloadUrl(uploaded.objectPath),
      },
      captions,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET() {
  try {
    await requireSessionUser();
    const voices = await getTTSProvider().listVoices();
    return jsonOk({ voices });
  } catch (error) {
    return jsonError(error);
  }
}
