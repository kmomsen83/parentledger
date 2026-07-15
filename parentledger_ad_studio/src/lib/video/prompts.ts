export const VIDEO_STYLES = [
  { value: "REAL_PARENT", label: "Real Parent", hint: "Authentic co-parent documentary feel" },
  { value: "DOCUMENTARY", label: "Documentary", hint: "Observational, natural light" },
  { value: "TIKTOK_CREATOR", label: "TikTok Creator", hint: "Handheld, conversational energy" },
  { value: "UGC", label: "UGC", hint: "User-generated phone footage aesthetic" },
  { value: "CINEMATIC", label: "Cinematic", hint: "Shallow DOF, controlled camera" },
  { value: "LIFESTYLE", label: "Lifestyle", hint: "Bright home interiors, calm" },
  { value: "MINIMALIST", label: "Minimalist", hint: "Clean frames, restrained motion" },
  { value: "MODERN", label: "Modern", hint: "Contemporary interiors, soft light" },
  { value: "EDUCATIONAL", label: "Educational", hint: "Clear demos, steady framing" },
] as const;

export type VideoStyleValue = (typeof VIDEO_STYLES)[number]["value"];

export const SCENE_PRESETS = [
  {
    id: "old-texts",
    title: "Searching through old text messages",
    purpose: "Problem",
    durationSeconds: 4,
    base:
      "Adult co-parent sits at a kitchen table scrolling through long smartphone message threads with a frustrated but controlled expression.",
  },
  {
    id: "receipts",
    title: "Organizing receipts",
    purpose: "Problem",
    durationSeconds: 4,
    base:
      "Close-up of an adult photographing a paper receipt with a smartphone on a bright kitchen counter.",
  },
  {
    id: "custody-notes",
    title: "Taking custody notes",
    purpose: "Solution habit",
    durationSeconds: 3,
    base:
      "Adult writes brief notes in a notebook beside a phone, calm focused expression, living room desk.",
  },
  {
    id: "calendar-check",
    title: "Checking custody calendar",
    purpose: "Feature beat",
    durationSeconds: 3,
    base:
      "Adult reviews a shared schedule on a smartphone calendar screen with a relieved expression. Do not show a readable app UI; keep phone screen softly out of focus.",
  },
  {
    id: "pickup-log",
    title: "Logging pickup",
    purpose: "Exchange",
    durationSeconds: 3,
    base:
      "Adult standing beside a parked modern SUV outside a school zone, tapping a phone to log a pickup. No children visible. Soft morning light.",
  },
  {
    id: "school-lot",
    title: "Walking into school parking lot",
    purpose: "Hook",
    durationSeconds: 3,
    base:
      "Adult walks across a school parking lot toward a parked vehicle, phone in hand, contemplative expression. No children, no school name signage readable.",
  },
  {
    id: "kitchen-table",
    title: "Parent sitting at kitchen table",
    purpose: "Reflection",
    durationSeconds: 4,
    base:
      "Adult sits alone at a sunlit kitchen table with coffee, reviewing paperwork and a phone, quiet emotional reflection.",
  },
  {
    id: "documents",
    title: "Reviewing documents",
    purpose: "Organization",
    durationSeconds: 4,
    base:
      "Adult sorts fictional unlabeled documents into folders on a clean desk. Calm, organized mood. No readable case numbers or real names.",
  },
  {
    id: "quiet-reflection",
    title: "Quiet emotional reflection",
    purpose: "Emotion",
    durationSeconds: 3,
    base:
      "Close portrait of an adult looking out a window with a soft, hopeful expression. Natural window light. Shallow depth of field.",
  },
  {
    id: "phone-closeup",
    title: "Phone close-up",
    purpose: "Transition",
    durationSeconds: 3,
    base:
      "Handheld close-up of an adult holding a smartphone. Screen content is blurred/unreadable. Soft living-room bokeh.",
  },
  {
    id: "living-room",
    title: "Modern living room",
    purpose: "Lifestyle",
    durationSeconds: 3,
    base:
      "Wide shot of a modern bright living room with an adult relaxing on a sofa using a phone calmly.",
  },
  {
    id: "coffee-shop",
    title: "Coffee shop discussion",
    purpose: "Conversation",
    durationSeconds: 4,
    base:
      "Two adults talking calmly in a coffee shop booth with phones face-down on the table. Documentary style. No children present.",
  },
] as const;

export const VEO_SAFETY_NEGATIVE =
  "children, minors, kids, baby, toddlers, recognizable celebrities, real people likeness, courtroom, judge, gavel, police, officers, handcuffs, mugshot, school name signs, street addresses, real names on documents, custody paperwork with case numbers, logos, app store screenshots, fake UI interfaces, brand marks, watermarks, text overlays, uncanny faces, exaggerated acting, cartoon, anime, surreal physics, violence, blood";

export const VEO_QUALITY_SUFFIX = [
  "vertical composition 9:16",
  "photorealistic",
  "4K quality detail",
  "cinematic realism",
  "natural human movement",
  "natural expressions",
  "authentic",
  "not overly polished",
  "no exaggerated acting",
  "high detail",
  "realistic smartphone footage aesthetic",
].join(", ");

const STYLE_SUFFIX: Record<string, string> = {
  REAL_PARENT: "documentary style, natural handheld smartphone footage, authentic co-parent mood",
  DOCUMENTARY: "documentary style, observational camera, available light",
  TIKTOK_CREATOR: "natural handheld smartphone footage, creator POV energy, authentic",
  UGC: "user-generated content aesthetic, casual handheld framing",
  CINEMATIC: "cinematic shallow depth of field, controlled camera move, soft anamorphic feel without logos",
  LIFESTYLE: "lifestyle photography lighting, bright interiors, calm pacing",
  MINIMALIST: "minimalist composition, clean background, restrained camera",
  MODERN: "modern interior design, soft daylight, contemporary wardrobe",
  EDUCATIONAL: "clear educational framing, steady camera, readable gestures without UI text",
};

export function stylePromptHints(style: string): string {
  return STYLE_SUFFIX[style] || STYLE_SUFFIX.REAL_PARENT!;
}

export type ScenePromptDraft = {
  order: number;
  purpose: string;
  durationSeconds: number;
  type: "HOOK" | "AI_BROLL" | "SCREENSHOT" | "CTA" | "DISCLAIMER";
  prompt: string;
  negativePrompt: string;
  insertScreenshot: boolean;
  deviceFrame: boolean;
};

export function buildScenePromptsFromScript(input: {
  hook: string;
  script: string;
  painPoint: string;
  videoStyle: string;
  durationSeconds: number;
}): ScenePromptDraft[] {
  const style = stylePromptHints(input.videoStyle);
  const total = Math.max(10, input.durationSeconds);
  const hookDur = Math.min(3, Math.max(2, Math.round(total * 0.2)));
  const problemDur = Math.min(4, Math.max(3, Math.round(total * 0.25)));
  const transitionDur = Math.min(4, Math.max(3, Math.round(total * 0.25)));
  const ctaDur = Math.max(3, total - hookDur - problemDur - transitionDur);

  const wrap = (core: string, extras: string) =>
    [
      core,
      extras,
      style,
      VEO_QUALITY_SUFFIX,
      "camera angle: eye-level to slight low angle",
      "lighting: natural soft daylight",
      "camera movement: subtle slow push-in or handheld drift",
      "lens style: 35mm–50mm equivalent",
      "emotion: controlled, relatable, hopeful",
      "Never show readable app interfaces or logos; phone screens stay softly out of focus.",
      "No children visible in frame.",
    ].join(" ");

  return [
    {
      order: 1,
      purpose: "Hook",
      durationSeconds: hookDur,
      type: "HOOK",
      insertScreenshot: false,
      deviceFrame: false,
      negativePrompt: VEO_SAFETY_NEGATIVE,
      prompt: wrap(
        `A realistic divorced parent sits inside a parked modern SUV outside a school zone, scrolling through text messages on a smartphone with a frustrated but controlled expression related to: "${input.hook}". Morning light through windshield. Shallow depth of field.`,
        "location: vehicle interior",
      ),
    },
    {
      order: 2,
      purpose: "Problem",
      durationSeconds: problemDur,
      type: "AI_BROLL",
      insertScreenshot: false,
      deviceFrame: false,
      negativePrompt: VEO_SAFETY_NEGATIVE,
      prompt: wrap(
        `Close cinematic coverage of a co-parent dealing with "${input.painPoint}" — organizing papers or photographing a receipt or scanning messages. Bright home kitchen. Photorealistic movement.`,
        "location: home kitchen",
      ),
    },
    {
      order: 3,
      purpose: "Transition",
      durationSeconds: transitionDur,
      type: "SCREENSHOT",
      insertScreenshot: true,
      deviceFrame: true,
      negativePrompt: VEO_SAFETY_NEGATIVE,
      prompt: wrap(
        `Parent smiling while opening a smartphone in a bright living room. Relaxed expression. Phone screen content must remain blurred/unreadable so a real ParentLedger screenshot can be composited later.`,
        "location: modern living room",
      ),
    },
    {
      order: 4,
      purpose: "CTA",
      durationSeconds: ctaDur,
      type: "CTA",
      insertScreenshot: false,
      deviceFrame: false,
      negativePrompt: VEO_SAFETY_NEGATIVE,
      prompt: wrap(
        `Hand holding a smartphone against a clean soft-neutral background with professional lighting. No logos on device or background. Vertical composition ready for end-card branding.`,
        "location: clean studio-like interior",
      ),
    },
  ];
}

export const PROMPT_REWRITE_ACTIONS = [
  "MORE_EMOTIONAL",
  "MORE_CINEMATIC",
  "MORE_REALISTIC",
  "MORE_DRAMATIC",
  "SIMPLER",
  "BETTER_LIGHTING",
  "CLOSER_CAMERA",
  "WIDER_SHOT",
  "POV_STYLE",
  "DOCUMENTARY",
] as const;

export type PromptRewriteAction = (typeof PROMPT_REWRITE_ACTIONS)[number];

export function rewriteScenePrompt(prompt: string, action: PromptRewriteAction): string {
  const additions: Record<PromptRewriteAction, string> = {
    MORE_EMOTIONAL: "Increase emotional intimacy while staying controlled and respectful. Soft eyes, quiet breath.",
    MORE_CINEMATIC: "Stronger cinematic framing, gentle dolly, shallow depth of field, filmic contrast.",
    MORE_REALISTIC: "More documentary realism, natural imperfections, available light, subtle handheld.",
    MORE_DRAMATIC: "Heighten stakes through lighting contrast and pacing, without melodrama or exaggerated acting.",
    SIMPLER: "Simplify the frame to one clear subject and one action. Remove clutter.",
    BETTER_LIGHTING: "Improve lighting: soft key from window, gentle fill, natural color temperature.",
    CLOSER_CAMERA: "Move closer: medium close-up / close-up framing on face or hands.",
    WIDER_SHOT: "Pull back to a wider environmental shot that still feels vertical and intimate.",
    POV_STYLE: "Shift toward first-person POV smartphone footage looking at the scene.",
    DOCUMENTARY: "Lean fully into observational documentary style with authentic micro-movements.",
  };
  return `${prompt.trim()} ${additions[action]} ${VEO_QUALITY_SUFFIX}`;
}
