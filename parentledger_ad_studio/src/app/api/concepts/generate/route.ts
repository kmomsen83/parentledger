import { NextRequest } from "next/server";
import { jsonError, jsonOk, rateLimit } from "@/lib/api";
import { prisma } from "@/lib/db";
import { getAIProvider } from "@/lib/ai";
import { maxWordsForDuration } from "@/lib/duration";
import { createAdWizardSchema } from "@/lib/schemas";
import { requirePermission } from "@/lib/session";
import { getOrgBrandSettings } from "@/lib/brand";
import { templateKeyForFormat } from "@/lib/constants";

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("generateScripts");
    if (!rateLimit(`concepts:${user.id}`, 20)) {
      return jsonError(new Error("Rate limit exceeded"), "Too many requests");
    }

    const body = createAdWizardSchema.parse(await req.json());
    const brand = await getOrgBrandSettings();
    if (!brand) {
      return jsonError(new Error("Brand settings missing"), "Configure brand settings first");
    }

    const enabledFeatures = brand.features
      .filter((f: { enabled: boolean }) => f.enabled)
      .map((f: { key: string }) => f.key);
    const ai = getAIProvider();
    const maxWords = maxWordsForDuration(body.durationSeconds, body.tone);
    const concepts = await ai.generateAdConcepts({
      ...body,
      enabledFeatures,
      cta: brand.primaryCta,
      disclaimer: brand.defaultDisclaimer,
      maxWords,
    });

    const project = await prisma.adProject.create({
      data: {
        userId: user.id,
        title: body.title || `${body.painPoint.slice(0, 48)} Ad`,
        campaignGoal: body.campaignGoal,
        platform: body.platform,
        durationSeconds: body.durationSeconds,
        audience: body.audience,
        customAudience: body.customAudience,
        painPoint: body.painPoint,
        creativeFormat: body.creativeFormat,
        tone: body.tone,
        templateKey: templateKeyForFormat(body.creativeFormat),
        selectedMediaIds: body.selectedMediaIds,
        status: "DRAFT",
        concepts: {
          create: concepts.map((c) => ({
            title: c.title,
            firstScreenHook: c.firstScreenHook,
            voiceoverScript: c.voiceoverScript,
            scenePlan: c.scenePlan,
            onScreenTextByScene: c.onScreenTextByScene,
            recommendedScreenshots: c.recommendedScreenshots,
            visualMovement: c.visualMovement,
            cta: c.cta,
            socialCaption: c.socialCaption,
            hashtags: c.hashtags,
            estimatedSpokenDuration: c.estimatedSpokenDuration,
            emotionalAngle: c.emotionalAngle,
            whyItMayPerform: c.whyItMayPerform,
            complianceWarnings: c.complianceWarnings,
            rawJson: c,
          })),
        },
      },
      include: { concepts: true },
    });

    await prisma.aIUsageLog.create({
      data: {
        userId: user.id,
        projectId: project.id,
        operation: "generateAdConcepts",
        promptVersion: "v1",
        model: process.env.MOCK_AI === "true" ? "mock" : process.env.OPENAI_MODEL || "openai",
        input: body,
        output: { conceptCount: concepts.length },
      },
    });

    return jsonOk({ project });
  } catch (error) {
    return jsonError(error);
  }
}
