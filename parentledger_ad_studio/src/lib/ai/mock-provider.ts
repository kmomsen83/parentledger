import { estimateSpokenDurationSeconds, maxWordsForDuration } from "@/lib/duration";
import type { AdConcept } from "@/lib/schemas";
import type { AIProvider, GenerateConceptsInput, ReviseScriptInput } from "@/lib/ai/types";

function baseHashtags(painPoint: string): string[] {
  return [
    "#ParentLedger",
    "#CoParenting",
    "#SharedCustody",
    "#CoparentingTips",
    painPoint.toLowerCase().includes("expense") ? "#SharedExpenses" : "#CustodySchedule",
  ];
}

function buildConcept(
  index: number,
  input: GenerateConceptsInput,
  variant: {
    title: string;
    hook: string;
    angle: string;
    why: string;
    scenes: string[];
  },
): AdConcept {
  const maxWords = input.maxWords || maxWordsForDuration(input.durationSeconds, input.tone);
  const scriptParts = [
    variant.hook,
    `I used to deal with ${input.painPoint.toLowerCase()}.`,
    "Now I keep it organized in ParentLedger — one place for the schedule, messages, and records that matter.",
    input.cta,
  ];
  let voiceoverScript = scriptParts.join(" ");
  const words = voiceoverScript.split(/\s+/);
  if (words.length > maxWords) {
    voiceoverScript = words.slice(0, maxWords).join(" ");
  }

  const scenePlan = variant.scenes.map((description, i) => ({
    order: i + 1,
    type: i === 0 ? "HOOK" : i === variant.scenes.length - 1 ? "CTA" : "SCREENSHOT",
    description,
    onScreenText: i === 0 ? variant.hook : description.slice(0, 42),
    recommendedScreenshot:
      i === 0 ? "hook-card" : i === variant.scenes.length - 1 ? "cta-card" : `app-screen-${i}`,
    visualMovement: i % 2 === 0 ? "slow-zoom-in" : "gentle-pan-right",
    durationHintSeconds: Number((input.durationSeconds / variant.scenes.length).toFixed(2)),
  }));

  return {
    title: variant.title,
    firstScreenHook: variant.hook,
    voiceoverScript,
    scenePlan,
    onScreenTextByScene: scenePlan.map((s) => s.onScreenText),
    recommendedScreenshots: scenePlan.map((s) => s.recommendedScreenshot),
    visualMovement: scenePlan.map((s) => s.visualMovement),
    cta: input.cta,
    socialCaption: `${variant.hook} ParentLedger helped me keep co-parenting details organized without the chaos.`,
    hashtags: baseHashtags(input.painPoint),
    estimatedSpokenDuration: estimateSpokenDurationSeconds(voiceoverScript, input.tone),
    emotionalAngle: variant.angle,
    whyItMayPerform: variant.why,
    complianceWarnings:
      /court|attorney|legal/i.test(input.painPoint)
        ? ["Include legal disclaimer on CTA card."]
        : [],
  };
}

export class MockAIProvider implements AIProvider {
  async generateAdConcepts(input: GenerateConceptsInput): Promise<AdConcept[]> {
    const pain = input.painPoint;
    const variants = [
      {
        title: `Real talk: ${pain.slice(0, 40)}`,
        hook: "Wait… we agreed on Tuesday.",
        angle: "Recognition of broken agreements",
        why: "Specific shared-memory hook stops the scroll.",
        scenes: ["Hook text", "Problem moment", "ParentLedger screen", "Calm CTA"],
      },
      {
        title: "From scattered texts to one record",
        hook: "I finally stopped searching through old texts.",
        angle: "Relief after organization",
        why: "Before/after clarity with authentic first person.",
        scenes: ["Messy text metaphor", "Search fatigue", "Organized timeline", "Download CTA"],
      },
      {
        title: "Document every exchange",
        hook: "This is how I document every custody exchange.",
        angle: "Practical routine",
        why: "Shows a concrete habit viewers can copy.",
        scenes: ["Exchange moment", "Check-in screen", "Timestamp clarity", "CTA"],
      },
      {
        title: "Money without the argument",
        hook: "No more guessing who paid for what.",
        angle: "Expense clarity",
        why: "Universal co-parenting pain with simple proof.",
        scenes: ["Receipt stress", "Expense entry", "Shared status", "CTA"],
      },
      {
        title: `One place for ${input.audience.toLowerCase()}`,
        hook: "I needed one place for all of it.",
        angle: "Overwhelm to calm",
        why: "Broad problem framing with soft emotional close.",
        scenes: ["Scattered pieces", "App overview", "Organized hub", "Disclaimer + CTA"],
      },
    ];

    // Make hooks vary with pain point so concepts feel tailored
    if (/expense|receipt|unpaid/i.test(pain)) {
      variants[0].hook = "They said they never approved the expense.";
    } else if (/calendar|schedule|custody/i.test(pain)) {
      variants[0].hook = "Wait… we agreed on Tuesday.";
    } else if (/message|said that|conflict/i.test(pain)) {
      variants[0].hook = "I never said that — so I opened the record.";
    } else if (/attorney|court|export|legal/i.test(pain)) {
      variants[0].hook = "I wish I had this during my divorce.";
      variants[0].scenes[3] = "Disclaimer + attorney-ready CTA";
    }

    return variants.map((v, i) => buildConcept(i, input, v));
  }

  async reviseScript(input: ReviseScriptInput) {
    let hook = input.hook;
    let script = input.voiceoverScript;
    let notes = "";

    switch (input.action) {
      case "SHORTEN":
      case "FIX_TIMING": {
        const max = maxWordsForDuration(input.durationSeconds, input.tone);
        const words = script.split(/\s+/);
        script = words.slice(0, max).join(" ");
        notes = `Trimmed to ~${max} words for ${input.durationSeconds}s.`;
        break;
      }
      case "STRONGER_HOOK":
        hook = hook.replace(/^/, "").length > 0 ? hook.split(".")[0]! : "Hold on — that schedule change was in writing.";
        if (!hook.includes("…") && !hook.includes("?")) {
          hook = `${hook.replace(/\.$/, "")}.`;
        }
        notes = "Tightened the opening line.";
        break;
      case "LESS_SALESY":
        script = script
          .replace(/\bamazing\b/gi, "helpful")
          .replace(/\bgame[- ]?changer\b/gi, "simple fix")
          .replace(/\bdownload now\b/gi, "here's what I use");
        notes = "Removed hype language.";
        break;
      case "MORE_EMOTIONAL":
        script = `${script} It took a lot of stress off my plate.`;
        notes = "Added a grounded emotional close.";
        break;
      case "MORE_PROFESSIONAL":
        script = script.replace(/\bgotta\b/gi, "need to").replace(/\bkinda\b/gi, "kind of");
        notes = "Slightly more polished wording.";
        break;
      case "MORE_NATURAL":
        script = script.replace(/\butilize\b/gi, "use").replace(/\bleverage\b/gi, "use");
        notes = "Made phrasing more conversational.";
        break;
      case "GENERATE_ALTERNATIVES":
        hook = "I needed one place for all of it.";
        notes = "Provided an alternate authentic hook.";
        break;
    }

    return {
      hook,
      voiceoverScript: script.trim(),
      cta: input.cta ?? "Download ParentLedger on the App Store or Google Play.",
      socialCaption:
        input.socialCaption ??
        `${hook} Keeping co-parenting details organized in one place made things calmer.`,
      hashtags: input.hashtags ?? baseHashtags(script),
      notes,
    };
  }

  async generateHooks(input: { painPoint: string; tone: string; count?: number }) {
    const count = input.count ?? 5;
    const pool = [
      "Wait… we agreed on Tuesday.",
      "They said they never approved the expense.",
      "I finally stopped searching through old texts.",
      "This is how I document every custody exchange.",
      "I wish I had this during my divorce.",
      "No more guessing who paid for what.",
      "I needed one place for all of it.",
    ];
    return pool.slice(0, count);
  }

  async generateCaptions(input: { script: string; platform: string }) {
    return `${input.script.split(".")[0]}. Keeping co-parenting organized with ParentLedger.`;
  }

  async generateHashtags(input: { painPoint: string; platform: string }) {
    return baseHashtags(input.painPoint);
  }

  async checkMarketingClaims(text: string) {
    const warnings: string[] = [];
    if (/guarantee/i.test(text)) warnings.push("Avoid guarantee language.");
    if (/legal advice/i.test(text)) warnings.push("Do not claim legal advice.");
    return warnings;
  }

  async estimateDuration(script: string, tone: string) {
    return estimateSpokenDurationSeconds(script, tone);
  }

  async recommendMediaSequence(input: { format: string; mediaDescriptions: string[] }) {
    return input.mediaDescriptions.slice(0, 5);
  }
}
