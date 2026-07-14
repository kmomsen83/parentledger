import { z } from "zod";

export const campaignGoalSchema = z.enum([
  "APP_DOWNLOADS",
  "FREE_TRIAL_STARTS",
  "FEATURE_AWARENESS",
  "PROBLEM_AWARENESS",
  "RETARGETING",
  "ORGANIC_SOCIAL",
  "APP_STORE_PROMO",
]);

export const platformSchema = z.enum([
  "TIKTOK",
  "INSTAGRAM_REELS",
  "FACEBOOK_REELS",
  "YOUTUBE_SHORTS",
  "UNIVERSAL_VERTICAL",
]);

export const creativeFormatSchema = z.enum([
  "REAL_USER_STORY",
  "PROBLEM_SOLUTION",
  "TEXT_MESSAGE_SCENARIO",
  "SCREEN_RECORDING_WALKTHROUGH",
  "WISH_I_HAD_THIS",
  "THREE_REASONS",
  "BEFORE_AFTER",
  "PARENT_POV",
  "ATTORNEY_POV",
  "FEATURE_DEMONSTRATION",
  "MYTH_VS_REALITY",
  "COMMENT_REPLY",
  "APP_DISCOVERY",
  "QUIET_EMOTIONAL_STORY",
  "DIRECT_RESPONSE",
]);

export const toneSchema = z.enum([
  "AUTHENTIC",
  "CALM",
  "RELATABLE",
  "FRUSTRATED_CONTROLLED",
  "REASSURING",
  "SERIOUS",
  "EMOTIONAL",
  "CONFIDENT",
  "EDUCATIONAL",
  "URGENT",
  "LIGHT_HUMOR",
]);

export const adLengthSchema = z.union([
  z.literal(10),
  z.literal(15),
  z.literal(20),
  z.literal(30),
]);

export const createAdWizardSchema = z.object({
  campaignGoal: campaignGoalSchema,
  platform: platformSchema.default("UNIVERSAL_VERTICAL"),
  durationSeconds: adLengthSchema.default(15),
  audience: z.string().min(2),
  customAudience: z.string().optional(),
  painPoint: z.string().min(2),
  creativeFormat: creativeFormatSchema.default("REAL_USER_STORY"),
  tone: toneSchema.default("AUTHENTIC"),
  selectedMediaIds: z.array(z.string()).default([]),
  title: z
    .string()
    .max(120)
    .optional()
    .transform((v) => (v && v.trim().length >= 2 ? v.trim() : undefined)),
});

export const scenePlanItemSchema = z.object({
  order: z.number().int().positive(),
  type: z.string(),
  description: z.string(),
  onScreenText: z.string(),
  recommendedScreenshot: z.string(),
  visualMovement: z.string(),
  durationHintSeconds: z.number().positive().optional(),
});

export const adConceptSchema = z.object({
  title: z.string().min(2),
  firstScreenHook: z.string().min(2).max(120),
  voiceoverScript: z.string().min(10),
  scenePlan: z.array(scenePlanItemSchema).min(2),
  onScreenTextByScene: z.array(z.string()).min(1),
  recommendedScreenshots: z.array(z.string()).min(1),
  visualMovement: z.array(z.string()).min(1),
  cta: z.string().min(2),
  socialCaption: z.string().min(2),
  hashtags: z.array(z.string()).min(1),
  estimatedSpokenDuration: z.number().positive(),
  emotionalAngle: z.string().min(2),
  whyItMayPerform: z.string().min(2),
  complianceWarnings: z.array(z.string()).default([]),
});

export const adConceptsResponseSchema = z.object({
  concepts: z.array(adConceptSchema).length(5),
});

export const scriptRevisionActionSchema = z.enum([
  "MORE_NATURAL",
  "SHORTEN",
  "STRONGER_HOOK",
  "LESS_SALESY",
  "MORE_EMOTIONAL",
  "MORE_PROFESSIONAL",
  "GENERATE_ALTERNATIVES",
  "FIX_TIMING",
]);

export const scriptRevisionRequestSchema = z.object({
  action: scriptRevisionActionSchema,
  projectId: z.string().optional(),
  hook: z.string(),
  voiceoverScript: z.string(),
  cta: z.string().optional(),
  socialCaption: z.string().optional(),
  hashtags: z.array(z.string()).optional(),
  durationSeconds: adLengthSchema,
  tone: toneSchema,
  enabledFeatures: z.array(z.string()).default([]),
});

export const scriptRevisionResponseSchema = z.object({
  hook: z.string(),
  voiceoverScript: z.string(),
  cta: z.string(),
  socialCaption: z.string(),
  hashtags: z.array(z.string()),
  notes: z.string().optional(),
});

export const compositionPropsSchema = z.object({
  title: z.string(),
  hook: z.string(),
  cta: z.string(),
  disclaimer: z.string(),
  brandName: z.string().default("ParentLedger"),
  primaryColor: z.string().default("#1B4F72"),
  secondaryColor: z.string().default("#148F77"),
  accentColor: z.string().default("#5DADE2"),
  captionStyle: z.string().default("CLEAN_WHITE"),
  logoVisible: z.boolean().default(true),
  voiceVolume: z.number().min(0).max(1).default(1),
  musicVolume: z.number().min(0).max(1).default(0.15),
  voiceoverUrl: z.string().nullable().optional(),
  durationInFrames: z.number().int().positive(),
  fps: z.number().int().positive().default(30),
  scenes: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      startFrame: z.number().int().nonnegative(),
      durationFrames: z.number().int().positive(),
      mediaUrl: z.string().nullable().optional(),
      captionText: z.string().nullable().optional(),
      headline: z.string().nullable().optional(),
      supportingText: z.string().nullable().optional(),
      disclaimer: z.string().nullable().optional(),
      cta: z.string().nullable().optional(),
      deviceFrame: z.boolean().default(true),
      logoVisible: z.boolean().default(true),
      animation: z.string().nullable().optional(),
      transition: z.string().default("FADE"),
      messages: z
        .array(z.object({ from: z.enum(["them", "me"]), text: z.string() }))
        .optional(),
      expense: z
        .object({
          label: z.string(),
          amount: z.string(),
          date: z.string(),
          status: z.string(),
        })
        .optional(),
      calendarBlocks: z
        .array(z.object({ day: z.string(), label: z.string(), color: z.string() }))
        .optional(),
    }),
  ),
  captions: z.array(
    z.object({
      text: z.string(),
      startMs: z.number().nonnegative(),
      endMs: z.number().positive(),
      emphasisWords: z.array(z.string()).default([]),
    }),
  ),
});

export type CompositionProps = z.infer<typeof compositionPropsSchema>;
export type AdConcept = z.infer<typeof adConceptSchema>;
export type CreateAdWizardInput = z.infer<typeof createAdWizardSchema>;
