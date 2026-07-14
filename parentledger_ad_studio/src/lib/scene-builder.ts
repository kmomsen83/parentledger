import {
  allocateSceneTimings,
  framesFromSeconds,
  segmentCaptions,
} from "@/lib/duration";
import type { CompositionProps } from "@/lib/schemas";
import { templateKeyForFormat, TEMPLATE_DEFS } from "@/lib/constants";

export function buildCompositionProps(input: {
  title: string;
  hook: string;
  script: string;
  cta: string;
  disclaimer: string;
  brandName?: string;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  captionStyle?: string;
  logoVisible?: boolean;
  voiceVolume?: number;
  musicVolume?: number;
  voiceoverUrl?: string | null;
  durationSeconds: number;
  creativeFormat?: string;
  templateKey?: string;
  mediaUrls?: string[];
}): { props: CompositionProps; compositionId: string } {
  const fps = 30;
  const durationInFrames = framesFromSeconds(input.durationSeconds, fps);
  const templateKey =
    input.templateKey || templateKeyForFormat(input.creativeFormat || "REAL_USER_STORY");
  const template = TEMPLATE_DEFS.find((t) => t.key === templateKey) ?? TEMPLATE_DEFS[0];

  const captions = segmentCaptions(input.script, input.durationSeconds * 1000);

  let sceneTypes: string[] = ["HOOK", "SCREENSHOT", "FEATURE_CARD", "CTA"];
  if (templateKey === "message-conflict") {
    sceneTypes = ["HOOK", "TEXT_MESSAGE", "SCREENSHOT", "CTA"];
  } else if (templateKey === "expense-receipt") {
    sceneTypes = ["HOOK", "RECEIPT", "EXPENSE", "CTA"];
  } else if (templateKey === "custody-calendar") {
    sceneTypes = ["HOOK", "CALENDAR", "SCREENSHOT", "CTA"];
  } else if (templateKey === "legal-organization") {
    sceneTypes = ["HOOK", "FEATURE_CARD", "DISCLAIMER", "CTA"];
  } else if (templateKey === "feature-montage") {
    sceneTypes = ["HOOK", "CALENDAR", "EXPENSE", "SCREENSHOT", "CTA"];
  }

  const timings = allocateSceneTimings(sceneTypes.length, durationInFrames);
  const scenes = sceneTypes.map((type, i) => {
    const timing = timings[i]!;
    return {
      id: `scene-${i + 1}`,
      type,
      startFrame: timing.startFrame,
      durationFrames: timing.durationFrames,
      mediaUrl: input.mediaUrls?.[i] ?? null,
      captionText: captions[i]?.text ?? null,
      headline: i === 0 ? input.hook : type === "CTA" ? input.cta : `ParentLedger ${type.toLowerCase()}`,
      supportingText: null,
      disclaimer: type === "DISCLAIMER" ? input.disclaimer : null,
      cta: type === "CTA" ? input.cta : null,
      deviceFrame: type === "SCREENSHOT" || type === "SCREEN_RECORDING",
      logoVisible: input.logoVisible ?? true,
      animation: "slow-zoom",
      transition: "FADE",
      messages:
        type === "TEXT_MESSAGE"
          ? [
              { from: "them" as const, text: "I never agreed to that day." },
              { from: "me" as const, text: "It was in our shared schedule." },
            ]
          : undefined,
      expense:
        type === "EXPENSE" || type === "RECEIPT"
          ? {
              label: "School supplies",
              amount: "$48.20",
              date: "Apr 3",
              status: "Logged",
            }
          : undefined,
      calendarBlocks:
        type === "CALENDAR"
          ? [
              { day: "Fri", label: "Parent A", color: input.primaryColor || "#1B4F72" },
              { day: "Sat", label: "Parent B", color: input.secondaryColor || "#148F77" },
              { day: "Sun", label: "Parent B", color: input.secondaryColor || "#148F77" },
            ]
          : undefined,
    };
  });

  return {
    compositionId: template.compositionId,
    props: {
      title: input.title,
      hook: input.hook,
      cta: input.cta,
      disclaimer: input.disclaimer,
      brandName: input.brandName || "ParentLedger",
      primaryColor: input.primaryColor || "#1B4F72",
      secondaryColor: input.secondaryColor || "#148F77",
      accentColor: input.accentColor || "#5DADE2",
      captionStyle: input.captionStyle || "CLEAN_WHITE",
      logoVisible: input.logoVisible ?? true,
      voiceVolume: input.voiceVolume ?? 1,
      musicVolume: input.musicVolume ?? 0.15,
      voiceoverUrl: input.voiceoverUrl ?? null,
      durationInFrames,
      fps,
      scenes,
      captions,
    },
  };
}
