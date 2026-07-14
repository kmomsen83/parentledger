import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requireSessionUser } from "@/lib/session";
import { hasPermission } from "@/lib/rbac";
import { getOrgBrandSettings } from "@/lib/brand";
import { checkMarketingClaims } from "@/lib/compliance";
import { estimateSpokenDurationSeconds } from "@/lib/duration";

const schema = z.object({
  projectId: z.string().optional(),
  text: z.string().optional(),
  durationSeconds: z.number().optional(),
  tone: z.string().optional(),
  hook: z.string().optional(),
  cta: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!hasPermission(user.role, "viewProjects") && !hasPermission(user.role, "editProjects")) {
      throw new AppError("Forbidden", 403, "FORBIDDEN");
    }
    const body = schema.parse(await req.json());
    const brand = await getOrgBrandSettings();
    const enabledFeatures =
      brand?.features
        .filter((f: { enabled: boolean }) => f.enabled)
        .map((f: { key: string }) => f.key) ?? [];

    let text = body.text || "";
    let durationSeconds = body.durationSeconds || 15;
    let tone = body.tone || "AUTHENTIC";
    let hasCta = Boolean(body.cta);
    let hook = body.hook || "";

    if (body.projectId) {
      const project = await prisma.adProject.findFirst({
        where: { id: body.projectId, deletedAt: null },
      });
      if (!project) throw new AppError("Project not found", 404);
      text = [project.hook, project.voiceoverScript, project.cta, project.socialCaption]
        .filter(Boolean)
        .join("\n");
      durationSeconds = project.durationSeconds;
      tone = project.tone;
      hasCta = Boolean(project.cta);
      hook = project.hook || "";
    }

    const findings = checkMarketingClaims({
      text,
      enabledFeatures,
      durationSeconds,
      estimatedSpokenSeconds: estimateSpokenDurationSeconds(
        text.split("\n")[1] || text,
        tone,
      ),
      hasDisclaimer: Boolean(brand?.defaultDisclaimer),
      hasCta,
      onScreenTextMaxChars: hook.length,
    });

    return jsonOk({ findings });
  } catch (error) {
    return jsonError(error);
  }
}
