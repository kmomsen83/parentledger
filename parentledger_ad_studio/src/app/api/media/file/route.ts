import { NextRequest } from "next/server";
import { jsonError, AppError } from "@/lib/api";
import { auth } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { getStorageProvider } from "@/lib/storage";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac";
import type { Role } from "@prisma/client";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const key = url.searchParams.get("key");
    if (!key) throw new AppError("Missing key");

    const token = url.searchParams.get("token");
    const env = getEnv();
    const session = await auth();
    const isRenderWorker = Boolean(token && token === env.AUTH_SECRET);

    if (!session?.user?.id && !isRenderWorker) {
      throw new AppError("Unauthorized", 401);
    }

    if (!isRenderWorker && session?.user?.id) {
      const role = (session.user.role || "VIEWER") as Role;
      if (!hasPermission(role, "viewProjects") && !hasPermission(role, "downloadExports")) {
        throw new AppError("Forbidden", 403);
      }

      const asset = await prisma.mediaAsset.findFirst({
        where: {
          deletedAt: null,
          OR: [
            { storageKey: key },
            { objectPath: key },
            { thumbnailKey: key },
          ],
        },
      });
      const render = await prisma.renderOutput.findFirst({
        where: { OR: [{ storageKey: key }, { objectPath: key }] },
      });
      const voice = await prisma.voiceover.findFirst({
        where: { OR: [{ storageKey: key }, { objectPath: key }] },
      });
      if (!asset && !render && !voice) {
        throw new AppError("Forbidden", 403);
      }
    }

    const storage = getStorageProvider();
    const data = await storage.downloadFile(key);
    const ext = key.toLowerCase();
    const type = ext.endsWith(".png")
      ? "image/png"
      : ext.endsWith(".jpg") || ext.endsWith(".jpeg")
        ? "image/jpeg"
        : ext.endsWith(".webp")
          ? "image/webp"
          : ext.endsWith(".mp4")
            ? "video/mp4"
            : ext.endsWith(".mp3")
              ? "audio/mpeg"
              : "application/octet-stream";

    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": type,
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
