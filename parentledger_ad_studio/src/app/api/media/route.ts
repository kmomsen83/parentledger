import { NextRequest } from "next/server";
import sharp from "sharp";
import { z } from "zod";
import { jsonError, jsonOk, rateLimit, AppError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { validateUpload } from "@/lib/media/validation";
import { createThumbnail, getStorageProvider, storagePaths } from "@/lib/storage";
import { requirePermission } from "@/lib/session";
import { randomUUID } from "node:crypto";

const metaSchema = z.object({
  category: z
    .enum([
      "APP_SCREENSHOTS",
      "SCREEN_RECORDINGS",
      "LOGOS",
      "ICONS",
      "BACKGROUNDS",
      "RECEIPTS",
      "CALENDAR",
      "MESSAGES",
      "EXPENSES",
      "DOCUMENTS",
      "EXCHANGE_CHECK_IN",
      "OTHER",
    ])
    .default("OTHER"),
  isBrandAsset: z.coerce.boolean().default(false),
  description: z.string().optional(),
  redacted: z.coerce.boolean().default(false),
  tags: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    await requirePermission("viewProjects");
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim();
    const category = searchParams.get("category");
    const favorite = searchParams.get("favorite");

    const assets = await prisma.mediaAsset.findMany({
      where: {
        deletedAt: null,
        ...(category ? { category: category as never } : {}),
        ...(favorite === "true" ? { isFavorite: true } : {}),
        ...(q
          ? {
              OR: [
                { originalName: { contains: q, mode: "insensitive" } },
                { description: { contains: q, mode: "insensitive" } },
                { tags: { some: { tag: { contains: q, mode: "insensitive" } } } },
              ],
            }
          : {}),
      },
      include: { tags: true },
      orderBy: { createdAt: "desc" },
    });

    const storage = getStorageProvider();
    const withUrls = await Promise.all(
      assets.map(async (asset) => ({
        ...asset,
        url: await storage.createSignedDownloadUrl(asset.objectPath || asset.storageKey),
        thumbnailUrl: asset.thumbnailKey
          ? await storage.createSignedDownloadUrl(asset.thumbnailKey)
          : null,
      })),
    );

    return jsonOk({ assets: withUrls });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("uploadMedia");
    if (!rateLimit(`upload:${user.id}`, 30)) {
      throw new AppError("Rate limit exceeded", 429);
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AppError("Missing file");
    }

    const meta = metaSchema.parse({
      category: form.get("category") ?? "OTHER",
      isBrandAsset: form.get("isBrandAsset") ?? false,
      description: form.get("description") ?? undefined,
      redacted: form.get("redacted") ?? false,
      tags: form.get("tags") ?? undefined,
    });

    const buffer = Buffer.from(await file.arrayBuffer());
    const validation = validateUpload({
      filename: file.name,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: buffer.length,
      isBrandAsset: meta.isBrandAsset,
    });
    if (!validation.ok) throw new AppError(validation.error);

    let width: number | undefined;
    let height: number | undefined;
    let thumbnailKey: string | undefined;
    const storage = getStorageProvider();
    const assetId = randomUUID();
    const storageKey = storagePaths.upload(user.id, null, assetId, file.name);

    if (file.type.startsWith("image/") && file.type !== "image/svg+xml") {
      const metaImg = await sharp(buffer).metadata();
      width = metaImg.width;
      height = metaImg.height;
      const thumb = await createThumbnail(buffer);
      thumbnailKey = storagePaths.thumbnail(storageKey);
      await storage.uploadFile(thumbnailKey, thumb, "image/png");
    }

    const uploaded = await storage.uploadFile(storageKey, buffer, file.type);
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";

    const asset = await prisma.mediaAsset.create({
      data: {
        userId: user.id,
        filename: storageKey.split("/").pop() || file.name,
        originalName: file.name,
        mimeType: file.type,
        extension: ext,
        sizeBytes: buffer.length,
        width,
        height,
        storageKey: uploaded.objectPath,
        objectPath: uploaded.objectPath,
        storageProvider: uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL",
        bucketName: uploaded.bucketName,
        thumbnailKey,
        category: meta.category,
        isBrandAsset: meta.isBrandAsset,
        description: meta.description,
        redacted: meta.redacted,
        tags: meta.tags
          ? {
              create: meta.tags
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean)
                .map((tag) => ({ tag })),
            }
          : undefined,
      },
      include: { tags: true },
    });

    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: "media.upload",
        entity: "MediaAsset",
        entityId: asset.id,
        metadata: { name: asset.originalName, size: asset.sizeBytes },
      },
    });

    return jsonOk({
      asset: {
        ...asset,
        url: await storage.createSignedDownloadUrl(asset.objectPath || asset.storageKey),
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requirePermission("deleteMedia");
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) throw new AppError("Missing id");

    const asset = await prisma.mediaAsset.findFirst({
      where: { id, deletedAt: null },
    });
    if (!asset) throw new AppError("Not found", 404);

    await prisma.mediaAsset.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
