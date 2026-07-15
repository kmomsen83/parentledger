import "dotenv/config";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { buildCompositionProps } from "../src/lib/scene-builder";
import { getRenderAssetUrl, getStorageProvider, storagePaths } from "../src/lib/storage";

const prisma = new PrismaClient();
const POLL_MS = 2000;

async function processJob(jobId: string) {
  const job = await prisma.renderJob.findUnique({
    where: { id: jobId },
    include: {
      project: {
        include: {
          voiceovers: { where: { isActive: true }, take: 1 },
        },
      },
    },
  });
  if (!job) return;

  // Temporary working space only — never persist under /app/storage or cwd/storage.
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "adstudio-render-"));
  let outputPath: string | null = null;

  try {
    await prisma.renderJob.update({
      where: { id: job.id },
      data: { status: "PREPARING", startedAt: new Date(), progress: 0.05 },
    });

    const brand = await prisma.brandSettings.findUnique({ where: { userId: job.userId } });
    const storage = getStorageProvider();
    const voice = job.project.voiceovers[0];
    const voiceKey = voice?.objectPath || voice?.storageKey;
    const voiceoverUrl = voiceKey ? await getRenderAssetUrl(voiceKey) : null;

    const selectedMediaIds = job.project.selectedMediaIds ?? [];
    const selectedMedia =
      selectedMediaIds.length > 0
        ? await prisma.mediaAsset.findMany({
            where: {
              id: { in: selectedMediaIds },
              userId: job.userId,
              deletedAt: null,
            },
          })
        : [];
    const mediaById = new Map(selectedMedia.map((asset) => [asset.id, asset]));
    const mediaUrls = (
      await Promise.all(
        selectedMediaIds.map(async (id) => {
          const asset = mediaById.get(id);
          if (!asset) return null;
          return getRenderAssetUrl(asset.objectPath || asset.storageKey);
        }),
      )
    ).filter((url): url is string => Boolean(url));

    const { props, compositionId } = buildCompositionProps({
      title: job.project.title,
      hook: job.project.hook || "ParentLedger",
      script: job.project.voiceoverScript || "",
      cta: job.project.cta || brand?.primaryCta || "",
      disclaimer: brand?.defaultDisclaimer || "",
      durationSeconds: job.project.durationSeconds,
      templateKey: job.project.templateKey,
      creativeFormat: job.project.creativeFormat,
      brandName: brand?.brandName,
      primaryColor: brand?.primaryColor,
      secondaryColor: brand?.secondaryColor,
      accentColor: brand?.accentColor,
      captionStyle: job.project.captionStyle,
      logoVisible: job.project.logoVisible,
      voiceVolume: job.project.voiceVolume,
      musicVolume: job.project.musicVolume,
      voiceoverUrl,
      mediaUrls,
    });

    const entry = path.resolve(process.cwd(), "src/remotion/index.ts");
    const serveUrl = await bundle({
      entryPoint: entry,
      webpackOverride: (config) => config,
    });

    await prisma.renderJob.update({
      where: { id: job.id },
      data: { status: "RENDERING", progress: 0.2, compositionId },
    });

    const composition = await selectComposition({
      serveUrl,
      id: compositionId,
      inputProps: props,
    });

    const filename = `${job.projectId}-${job.id}.mp4`;
    outputPath = path.join(tmpDir, filename);

    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      outputLocation: outputPath,
      inputProps: props,
      onProgress: async ({ progress }) => {
        await prisma.renderJob.update({
          where: { id: job.id },
          data: { progress: Math.min(0.95, 0.2 + progress * 0.7) },
        });
      },
    });

    await prisma.renderJob.update({
      where: { id: job.id },
      data: { status: "UPLOADING", progress: 0.96 },
    });

    const file = await fs.readFile(outputPath);
    const storageKey = storagePaths.render(job.userId, job.projectId, job.id);
    const uploaded = await storage.uploadFile(storageKey, file, "video/mp4");

    await prisma.renderOutput.upsert({
      where: { renderJobId: job.id },
      create: {
        renderJobId: job.id,
        storageKey: uploaded.objectPath,
        objectPath: uploaded.objectPath,
        storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
        bucketName: uploaded.bucketName,
        fileSize: file.length,
        sizeBytes: file.length,
        durationMs: job.project.durationSeconds * 1000,
        durationSeconds: job.project.durationSeconds,
        mimeType: "video/mp4",
      },
      update: {
        storageKey: uploaded.objectPath,
        objectPath: uploaded.objectPath,
        storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
        bucketName: uploaded.bucketName,
        fileSize: file.length,
        sizeBytes: file.length,
        durationMs: job.project.durationSeconds * 1000,
        durationSeconds: job.project.durationSeconds,
      },
    });

    await prisma.renderJob.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        progress: 1,
        completedAt: new Date(),
        errorMessage: null,
      },
    });
    await prisma.adProject.update({
      where: { id: job.projectId },
      data: { status: "COMPLETE" },
    });
    console.log(`[worker] completed job ${job.id}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Render failed";
    console.error(`[worker] job ${jobId} failed:`, message);
    await prisma.renderJob.update({
      where: { id: jobId },
      data: {
        status: "FAILED",
        errorMessage: message,
        completedAt: new Date(),
      },
    });
    await prisma.adProject.update({
      where: { id: (await prisma.renderJob.findUnique({ where: { id: jobId } }))!.projectId },
      data: { status: "FAILED" },
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function tick() {
  const job = await prisma.renderJob.findFirst({
    where: { status: "QUEUED" },
    orderBy: { createdAt: "asc" },
  });
  if (job) {
    console.log(`[worker] picking job ${job.id}`);
    await processJob(job.id);
  }
}

async function main() {
  console.log("[worker] ParentLedger Ad Studio render worker started");
  for (;;) {
    try {
      await tick();
    } catch (error) {
      console.error("[worker] tick error", error);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
