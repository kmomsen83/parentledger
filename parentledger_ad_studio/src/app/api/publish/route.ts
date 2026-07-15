import { NextRequest } from "next/server";
import { ZipArchive } from "archiver";
import { PassThrough } from "node:stream";
import { z } from "zod";
import { jsonError, AppError, jsonOk } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requireSessionUser } from "@/lib/session";
import { hasPermission } from "@/lib/rbac";
import { getStorageProvider } from "@/lib/storage";

const markSchema = z.object({
  projectId: z.string(),
  platform: z.enum([
    "TIKTOK",
    "INSTAGRAM_REELS",
    "FACEBOOK_REELS",
    "YOUTUBE_SHORTS",
    "UNIVERSAL_VERTICAL",
  ]),
  postUrl: z.string().url().optional(),
  status: z.enum(["MANUALLY_POSTED", "READY", "DRAFT"]).default("MANUALLY_POSTED"),
});

async function requireExportOrDownload() {
  const user = await requireSessionUser();
  if (!hasPermission(user.role, "exportVideos") && !hasPermission(user.role, "downloadExports")) {
    throw new AppError("Forbidden", 403, "FORBIDDEN");
  }
  return user;
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireExportOrDownload();
    const body = markSchema.parse(await req.json());
    const project = await prisma.adProject.findFirst({
      where: { id: body.projectId, deletedAt: null },
    });
    if (!project) throw new AppError("Project not found", 404);

    const record = await prisma.publishingRecord.create({
      data: {
        projectId: project.id,
        userId: user.id,
        platform: body.platform,
        caption: project.socialCaption,
        hashtags: project.hashtags,
        status: body.status,
        postUrl: body.postUrl,
      },
    });
    return jsonOk({ record });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireExportOrDownload();
    const projectId = new URL(req.url).searchParams.get("projectId");
    if (!projectId) throw new AppError("Missing projectId");

    const project = await prisma.adProject.findFirst({
      where: { id: projectId, deletedAt: null },
      include: {
        renderJobs: {
          where: { status: "COMPLETED" },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { output: true },
        },
      },
    });
    if (!project) throw new AppError("Project not found", 404);
    const output = project.renderJobs[0]?.output;
    if (!output) throw new AppError("No completed render found", 404);

    const storage = getStorageProvider();
    const video = await storage.downloadFile(output.objectPath || output.storageKey);

    const pass = new PassThrough();
    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.pipe(pass);
    archive.append(video, { name: `${project.title.replace(/\s+/g, "-")}.mp4` });
    archive.append(project.socialCaption || "", { name: "caption.txt" });
    archive.append((project.hashtags || []).join(" "), { name: "hashtags.txt" });
    archive.append(project.cta || "", { name: "cta.txt" });
    archive.append(
      [
        `Title: ${project.title}`,
        `Hook: ${project.hook || ""}`,
        "",
        project.socialCaption || "",
        "",
        (project.hashtags || []).join(" "),
      ].join("\n"),
      { name: "youtube-description.txt" },
    );
    archive.append(
      JSON.stringify(
        {
          adapters: {
            metaContentPublishing: "future",
            tiktokContentPosting: "future",
            youtubeDataApi: "future",
            bufferScheduler: "future",
          },
          note: "Social posting adapters are scaffolding only until credentials and platform approval are configured.",
        },
        null,
        2,
      ),
      { name: "future-integrations.json" },
    );
    await archive.finalize();

    const chunks: Buffer[] = [];
    for await (const chunk of pass) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const zip = Buffer.concat(chunks);

    return new Response(new Uint8Array(zip), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${project.title.replace(/\s+/g, "-")}-publish-package.zip"`,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
