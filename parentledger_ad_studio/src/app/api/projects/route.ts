import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/session";
import { estimateSpokenDurationSeconds, segmentCaptions } from "@/lib/duration";
import { buildCompositionProps } from "@/lib/scene-builder";
import { getOrgBrandSettings } from "@/lib/brand";

export async function GET(req: NextRequest) {
  try {
    await requirePermission("viewProjects");
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const projects = await prisma.adProject.findMany({
      where: {
        deletedAt: null,
        ...(status ? { status: status as never } : {}),
      },
      include: {
        renderJobs: { orderBy: { createdAt: "desc" }, take: 1, include: { output: true } },
        concepts: { where: { selected: true }, take: 1 },
      },
      orderBy: { updatedAt: "desc" },
    });
    return jsonOk({ projects });
  } catch (error) {
    return jsonError(error);
  }
}

const selectConceptSchema = z.object({
  projectId: z.string(),
  conceptId: z.string(),
});

export async function POST(req: NextRequest) {
  try {
    await requirePermission("editProjects");
    const body = selectConceptSchema.parse(await req.json());
    const project = await prisma.adProject.findFirst({
      where: { id: body.projectId, deletedAt: null },
      include: { concepts: true },
    });
    if (!project) throw new AppError("Project not found", 404);
    const concept = project.concepts.find((c) => c.id === body.conceptId);
    if (!concept) throw new AppError("Concept not found", 404);

    await prisma.adConcept.updateMany({
      where: { projectId: project.id },
      data: { selected: false },
    });
    await prisma.adConcept.update({
      where: { id: concept.id },
      data: { selected: true },
    });

    const brand = await getOrgBrandSettings();
    const built = buildCompositionProps({
      title: project.title,
      hook: concept.firstScreenHook,
      script: concept.voiceoverScript,
      cta: concept.cta,
      disclaimer: brand?.defaultDisclaimer || "",
      durationSeconds: project.durationSeconds,
      creativeFormat: project.creativeFormat,
      templateKey: project.templateKey,
      brandName: brand?.brandName,
      primaryColor: brand?.primaryColor,
      secondaryColor: brand?.secondaryColor,
      accentColor: brand?.accentColor,
    });

    await prisma.scene.deleteMany({ where: { projectId: project.id } });
    await prisma.scene.createMany({
      data: built.props.scenes.map((s, index) => ({
        projectId: project.id,
        orderIndex: index,
        type: (["HOOK", "SCREENSHOT", "SCREEN_RECORDING", "TEXT_MESSAGE", "EXPENSE", "RECEIPT", "CALENDAR", "FEATURE_CARD", "TESTIMONIAL_STYLE", "DISCLAIMER", "CTA"].includes(s.type)
          ? s.type
          : "FEATURE_CARD") as never,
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
        transition: "FADE",
      })),
    });

    const captions = segmentCaptions(
      concept.voiceoverScript,
      estimateSpokenDurationSeconds(concept.voiceoverScript, project.tone) * 1000,
    );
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

    const updated = await prisma.adProject.update({
      where: { id: project.id },
      data: {
        selectedConceptId: concept.id,
        hook: concept.firstScreenHook,
        voiceoverScript: concept.voiceoverScript,
        cta: concept.cta,
        socialCaption: concept.socialCaption,
        hashtags: concept.hashtags,
        status: "READY",
      },
      include: {
        concepts: true,
        scenes: { orderBy: { orderIndex: "asc" } },
        captionSegments: { orderBy: { orderIndex: "asc" } },
      },
    });

    return jsonOk({ project: updated, composition: built });
  } catch (error) {
    return jsonError(error);
  }
}
