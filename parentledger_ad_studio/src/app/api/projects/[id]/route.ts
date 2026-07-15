import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/session";
import { getOrgBrandSettings } from "@/lib/brand";
import { buildCompositionProps } from "@/lib/scene-builder";
import { getStorageProvider } from "@/lib/storage";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requirePermission("viewProjects");
    const { id } = await ctx.params;
    const project = await prisma.adProject.findFirst({
      where: { id, deletedAt: null },
      include: {
        concepts: { orderBy: { createdAt: "asc" } },
        scenes: { orderBy: { orderIndex: "asc" } },
        captionSegments: { orderBy: { orderIndex: "asc" } },
        voiceovers: { orderBy: { version: "desc" } },
        scriptVersions: { orderBy: { createdAt: "desc" }, take: 10 },
        renderJobs: { orderBy: { createdAt: "desc" }, include: { output: true } },
        publishingRecords: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!project) throw new AppError("Not found", 404);

    const brand = await getOrgBrandSettings();
    const activeVoice = project.voiceovers.find((v: { isActive: boolean }) => v.isActive);
    const storage = getStorageProvider();
    const voiceoverUrl = activeVoice
      ? await storage.createSignedDownloadUrl(activeVoice.objectPath || activeVoice.storageKey)
      : null;

    const selectedMedia =
      project.selectedMediaIds.length > 0
        ? await prisma.mediaAsset.findMany({
            where: {
              id: { in: project.selectedMediaIds },
              deletedAt: null,
            },
          })
        : [];
    const mediaById = new Map(selectedMedia.map((asset) => [asset.id, asset]));
    const mediaUrls = (
      await Promise.all(
        project.selectedMediaIds.map(async (id) => {
          const asset = mediaById.get(id);
          if (!asset) return null;
          return storage.createSignedDownloadUrl(asset.objectPath || asset.storageKey);
        }),
      )
    ).filter((url): url is string => Boolean(url));

    const sceneAssetIds = project.scenes
      .map((s) => s.mediaAssetId)
      .filter((id): id is string => Boolean(id));
    const sceneAssets =
      sceneAssetIds.length > 0
        ? await prisma.mediaAsset.findMany({ where: { id: { in: sceneAssetIds } } })
        : [];
    const sceneAssetMap = new Map(sceneAssets.map((a) => [a.id, a]));

    const dbScenes = await Promise.all(
      project.scenes.map(async (s) => {
        const asset = s.mediaAssetId ? sceneAssetMap.get(s.mediaAssetId) : null;
        const url = asset
          ? await storage.createSignedDownloadUrl(asset.objectPath || asset.storageKey)
          : null;
        const isVideo = asset?.mimeType?.startsWith("video/") ?? false;
        const screenshotUrl =
          !isVideo && url
            ? url
            : mediaUrls[s.orderIndex] || mediaUrls[0] || null;
        return {
          id: s.id,
          type: s.type,
          startFrame: s.startFrame,
          durationFrames: s.durationFrames,
          captionText: s.captionText,
          headline: s.headline,
          supportingText: s.supportingText,
          disclaimer: s.disclaimer,
          cta: s.cta,
          deviceFrame: s.deviceFrame,
          logoVisible: s.logoVisible,
          animation: s.animation,
          mediaUrl: s.deviceFrame ? screenshotUrl : screenshotUrl,
          videoUrl: isVideo && !s.usePlaceholder ? url : null,
          usePlaceholder: s.usePlaceholder,
          playbackSpeed: s.playbackSpeed,
        };
      }),
    );

    const composition = buildCompositionProps({
      title: project.title,
      hook: project.hook || "ParentLedger",
      script: project.voiceoverScript || "",
      cta: project.cta || brand?.primaryCta || "",
      disclaimer: brand?.defaultDisclaimer || "",
      durationSeconds: project.durationSeconds,
      templateKey: project.templateKey,
      creativeFormat: project.creativeFormat,
      brandName: brand?.brandName,
      primaryColor: brand?.primaryColor,
      secondaryColor: brand?.secondaryColor,
      accentColor: brand?.accentColor,
      captionStyle: project.captionStyle,
      logoVisible: project.logoVisible,
      voiceVolume: project.voiceVolume,
      musicVolume: project.musicVolume,
      voiceoverUrl,
      mediaUrls,
      dbScenes: dbScenes.length > 0 ? dbScenes : undefined,
    });

    return jsonOk({ project, composition, brand });
  } catch (error) {
    return jsonError(error);
  }
}

const updateSchema = z.object({
  title: z.string().optional(),
  hook: z.string().optional(),
  voiceoverScript: z.string().optional(),
  cta: z.string().optional(),
  socialCaption: z.string().optional(),
  hashtags: z.array(z.string()).optional(),
  captionStyle: z
    .enum([
      "CLEAN_WHITE",
      "PARENTLEDGER_BLUE",
      "BOLD_CREATOR",
      "MINIMAL_LOWER_THIRD",
      "HIGHLIGHTED_KEYWORDS",
      "TEXT_MESSAGE_STYLE",
    ])
    .optional(),
  captionPosition: z.string().optional(),
  fontSize: z.number().optional(),
  logoVisible: z.boolean().optional(),
  voiceVolume: z.number().optional(),
  musicVolume: z.number().optional(),
  selectedMediaIds: z.array(z.string()).optional(),
  status: z.enum(["DRAFT", "READY", "RENDERING", "COMPLETE", "FAILED", "ARCHIVED"]).optional(),
});

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requirePermission("editProjects");
    const { id } = await ctx.params;
    const body = updateSchema.parse(await req.json());
    const existing = await prisma.adProject.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new AppError("Not found", 404);

    const project = await prisma.adProject.update({
      where: { id },
      data: body,
    });
    return jsonOk({ project });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requirePermission("deleteProjects");
    const { id } = await ctx.params;
    const existing = await prisma.adProject.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new AppError("Not found", 404);
    await prisma.adProject.update({
      where: { id },
      data: { deletedAt: new Date(), status: "ARCHIVED" },
    });
    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
