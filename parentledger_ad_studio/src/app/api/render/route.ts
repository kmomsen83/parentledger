import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requirePermission, requireSessionUser } from "@/lib/session";
import { hasPermission } from "@/lib/rbac";
import { getOrgBrandSettings } from "@/lib/brand";
import { checkMarketingClaims, hasBlockingIssues } from "@/lib/compliance";
import { estimateSpokenDurationSeconds } from "@/lib/duration";
import { buildCompositionProps } from "@/lib/scene-builder";

const schema = z.object({
  projectId: z.string(),
  force: z.boolean().optional(),
});

async function requireViewOrRender() {
  const user = await requireSessionUser();
  if (!hasPermission(user.role, "viewProjects") && !hasPermission(user.role, "renderAds")) {
    throw new AppError("Forbidden", 403, "FORBIDDEN");
  }
  return user;
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("renderAds");
    const body = schema.parse(await req.json());
    const project = await prisma.adProject.findFirst({
      where: { id: body.projectId, deletedAt: null },
      include: { voiceovers: { where: { isActive: true }, take: 1 } },
    });
    if (!project) throw new AppError("Project not found", 404);

    const brand = await getOrgBrandSettings();
    const enabledFeatures =
      brand?.features
        .filter((f: { enabled: boolean }) => f.enabled)
        .map((f: { key: string }) => f.key) ?? [];
    const text = [project.hook, project.voiceoverScript, project.cta, project.socialCaption]
      .filter(Boolean)
      .join("\n");
    const estimated = estimateSpokenDurationSeconds(project.voiceoverScript || "", project.tone);
    const findings = checkMarketingClaims({
      text,
      enabledFeatures,
      durationSeconds: project.durationSeconds,
      estimatedSpokenSeconds: estimated,
      hasDisclaimer: Boolean(brand?.defaultDisclaimer) && /legal|court|attorney|export/i.test(text)
        ? true
        : !/legal|court|attorney|export/i.test(text) || Boolean(brand?.defaultDisclaimer),
      hasCta: Boolean(project.cta),
      onScreenTextMaxChars: (project.hook || "").length,
    });

    // Always treat disclaimer as present when brand has default and legal topics appear —
    // scene builder injects disclaimer scene for legal templates.
    if (hasBlockingIssues(findings) && !body.force) {
      return jsonOk({ ok: false, findings }, 200);
    }

    const composition = buildCompositionProps({
      title: project.title,
      hook: project.hook || "",
      script: project.voiceoverScript || "",
      cta: project.cta || brand?.primaryCta || "",
      disclaimer: brand?.defaultDisclaimer || "",
      durationSeconds: project.durationSeconds,
      templateKey: project.templateKey,
      creativeFormat: project.creativeFormat,
    });

    const job = await prisma.renderJob.create({
      data: {
        projectId: project.id,
        userId: user.id,
        status: "QUEUED",
        progress: 0,
        compositionId: composition.compositionId,
      },
    });

    await prisma.adProject.update({
      where: { id: project.id },
      data: { status: "RENDERING" },
    });

    return jsonOk({ job, findings });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireViewOrRender();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new AppError("Missing id");
    const job = await prisma.renderJob.findFirst({
      where: { id },
      include: { output: true },
    });
    if (!job) throw new AppError("Not found", 404);
    return jsonOk({ job });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await requireViewOrRender();
    const id = new URL(req.url).searchParams.get("id");
    if (!id) throw new AppError("Missing id");
    const job = await prisma.renderJob.findFirst({ where: { id } });
    if (!job) throw new AppError("Not found", 404);
    if (["COMPLETED", "FAILED", "CANCELED"].includes(job.status)) {
      return jsonOk({ job });
    }
    const updated = await prisma.renderJob.update({
      where: { id },
      data: { status: "CANCELED", errorMessage: "Canceled by user" },
    });
    return jsonOk({ job: updated });
  } catch (error) {
    return jsonError(error);
  }
}
