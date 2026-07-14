import { NextRequest } from "next/server";
import { jsonError, jsonOk, rateLimit, AppError } from "@/lib/api";
import { getAIProvider } from "@/lib/ai";
import { prisma } from "@/lib/db";
import { scriptRevisionRequestSchema } from "@/lib/schemas";
import { requireSessionUser } from "@/lib/session";
import { hasPermission } from "@/lib/rbac";
import { getOrgBrandSettings } from "@/lib/brand";

export async function POST(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!hasPermission(user.role, "generateScripts") && !hasPermission(user.role, "editProjects")) {
      throw new AppError("Forbidden", 403, "FORBIDDEN");
    }
    if (!rateLimit(`revise:${user.id}`, 40)) {
      return jsonError(new Error("Rate limit exceeded"), "Too many requests");
    }
    const body = scriptRevisionRequestSchema.parse(await req.json());
    const projectId = body.projectId;
    const brand = await getOrgBrandSettings();
    const enabledFeatures =
      body.enabledFeatures.length > 0
        ? body.enabledFeatures
        : brand?.features
            .filter((f: { enabled: boolean }) => f.enabled)
            .map((f: { key: string }) => f.key) ?? [];

    const ai = getAIProvider();
    const result = await ai.reviseScript({ ...body, enabledFeatures });

    if (projectId) {
      const project = await prisma.adProject.findFirst({
        where: { id: projectId, deletedAt: null },
      });
      if (project) {
        await prisma.$transaction([
          prisma.scriptVersion.create({
            data: {
              projectId,
              label: body.action,
              hook: result.hook,
              script: result.voiceoverScript,
              cta: result.cta,
              caption: result.socialCaption,
              hashtags: result.hashtags,
            },
          }),
          prisma.adProject.update({
            where: { id: projectId },
            data: {
              hook: result.hook,
              voiceoverScript: result.voiceoverScript,
              cta: result.cta,
              socialCaption: result.socialCaption,
              hashtags: result.hashtags,
            },
          }),
        ]);
      }
    }

    return jsonOk(result);
  } catch (error) {
    return jsonError(error);
  }
}
