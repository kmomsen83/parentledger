/**
 * Deterministic safety trigger engine (Phase 10).
 *
 * Pure functions only — no Firestore, no network, no clock. Given normalized
 * text the engine always produces the same signals, which is what makes the
 * alert pipeline auditable and reproducible for counsel.
 *
 * The engine detects *language patterns worth a human review*. It does not
 * conclude that anything happened, does not score legal significance, and does
 * not rank remedies. Downstream policy converts signals into severity.
 */

import {
  clampConfidence,
  MIN_ALERT_CONFIDENCE,
  SafetyAlertCategory,
  SAFETY_ENGINE_VERSION,
} from "./safety_models";

export interface SafetyTriggerRule {
  ruleId: string;
  category: SafetyAlertCategory;
  /** Lowercase literal phrases matched on word boundaries. */
  terms: readonly string[];
  /** Signal strength 1–3; higher means a more specific phrase. */
  weight: number;
  /**
   * When true, a single match is treated as weak: the category needs another
   * matching rule before it can clear the alert threshold. Used for terms that
   * appear in ordinary co-parenting conversation.
   */
  corroborationRequired?: boolean;
}

/**
 * Rule table. Terms are intentionally phrase-heavy: single common words
 * produce noise, and a noisy urgent queue is a safety failure of its own.
 */
export const SAFETY_TRIGGER_RULES: readonly SafetyTriggerRule[] = [
  {
    ruleId: "abduction.threat_to_withhold",
    category: "possible_abduction_or_concealment",
    weight: 3,
    terms: [
      "never see them again",
      "never see him again",
      "never see her again",
      "you will never see",
      "you'll never see",
      "not bringing them back",
      "not bringing him back",
      "not bringing her back",
      "not returning them",
      "won't be returning",
      "keeping them from you",
      "taking the kids and leaving",
      "disappear with the kids",
      "you will never find us",
    ],
  },
  {
    ruleId: "abduction.concealment",
    category: "possible_abduction_or_concealment",
    weight: 2,
    terms: [
      "hiding the kids",
      "hiding them from you",
      "leaving the country",
      "out of the country with",
      "no forwarding address",
      "won't tell you where",
    ],
  },
  {
    ruleId: "physical_threat.direct",
    category: "possible_physical_threat",
    weight: 3,
    terms: [
      "i will kill you",
      "i'll kill you",
      "i will hurt you",
      "i'll hurt you",
      "beat you up",
      "put you in the hospital",
      "you're dead",
      "you are dead",
      "i will end you",
      "break your neck",
    ],
  },
  {
    ruleId: "physical_threat.implied",
    category: "possible_physical_threat",
    weight: 2,
    terms: [
      "come after you",
      "make you regret",
      "you'll be sorry",
      "watch your back",
      "next time i see you",
      "lay hands on",
    ],
  },
  {
    ruleId: "child_danger.supervision",
    category: "possible_child_safety_danger",
    weight: 3,
    terms: [
      "left alone in the car",
      "locked in the car",
      "left them alone",
      "left him alone",
      "left her alone",
      "wandered off",
      "found in the street",
      "no one was watching",
    ],
  },
  {
    ruleId: "child_danger.condition",
    category: "possible_child_safety_danger",
    weight: 2,
    terms: [
      "not safe with",
      "came home with bruises",
      "has bruises",
      "burn mark",
      "no car seat",
      "without a car seat",
      "unsupervised with",
    ],
  },
  {
    ruleId: "weapon.firearm",
    category: "possible_weapon_reference",
    weight: 3,
    terms: [
      "gun",
      "guns",
      "handgun",
      "firearm",
      "firearms",
      "pistol",
      "shotgun",
      "rifle",
      "ammunition",
      "loaded weapon",
    ],
  },
  {
    ruleId: "weapon.other",
    category: "possible_weapon_reference",
    weight: 2,
    corroborationRequired: true,
    terms: ["knife", "blade", "weapon", "armed", "brandished"],
  },
  {
    ruleId: "protection_order.contact",
    category: "possible_protection_order_contact",
    weight: 3,
    terms: [
      "restraining order",
      "protection order",
      "protective order",
      "no contact order",
      "no-contact order",
      "violated the order",
      "violating the order",
      "not supposed to contact me",
      "not allowed to contact me",
    ],
  },
  {
    ruleId: "police.contact",
    category: "police_involvement",
    weight: 3,
    terms: [
      "called the police",
      "calling the police",
      "call the cops",
      "called 911",
      "police report",
      "officer came",
      "the sheriff",
      "welfare check",
      "he was arrested",
      "she was arrested",
      "i was arrested",
    ],
  },
  {
    ruleId: "police.investigation",
    category: "police_involvement",
    weight: 2,
    corroborationRequired: true,
    terms: ["cps", "child protective services", "detective", "investigator", "case number"],
  },
  {
    ruleId: "intoxication.exchange",
    category: "possible_intoxicated_exchange",
    weight: 3,
    terms: [
      "showed up drunk",
      "was drunk",
      "clearly intoxicated",
      "under the influence",
      "smelled like alcohol",
      "smells like alcohol",
      "slurring",
      "driving drunk",
      "drunk driving",
      "dui",
    ],
  },
  {
    ruleId: "intoxication.substance",
    category: "possible_intoxicated_exchange",
    weight: 2,
    corroborationRequired: true,
    terms: ["drinking again", "been drinking", "high on", "using again", "pills"],
  },
  {
    ruleId: "medical.emergency",
    category: "possible_medical_emergency",
    weight: 3,
    terms: [
      "call an ambulance",
      "called an ambulance",
      "emergency room",
      "not breathing",
      "unconscious",
      "unresponsive",
      "having a seizure",
      "allergic reaction",
      "anaphylaxis",
      "rushed to the hospital",
    ],
  },
  {
    ruleId: "medical.urgent_care",
    category: "possible_medical_emergency",
    weight: 2,
    corroborationRequired: true,
    terms: ["urgent care", "high fever", "stitches", "broken arm", "broken leg", "concussion"],
  },
  {
    ruleId: "self_harm.statement",
    category: "possible_self_harm",
    weight: 3,
    terms: [
      "kill myself",
      "end my life",
      "end it all",
      "hurt myself",
      "harm myself",
      "commit suicide",
      "not worth living",
      "better off without me",
      "don't want to be here anymore",
    ],
  },
  {
    ruleId: "stalking.surveillance",
    category: "possible_stalking",
    weight: 3,
    terms: [
      "following me",
      "followed me",
      "parked outside my",
      "outside my house",
      "showed up at my work",
      "showed up at my job",
      "watching my house",
      "tracking my phone",
      "put a tracker",
      "keeps showing up",
    ],
  },
  {
    ruleId: "abandonment.exchange",
    category: "possible_abandonment",
    weight: 3,
    terms: [
      "no one came to pick",
      "nobody picked them up",
      "left him at school",
      "left her at school",
      "left them at daycare",
      "still waiting at",
      "waiting for over an hour",
      "you never showed up",
    ],
  },
  {
    ruleId: "abandonment.refusal",
    category: "possible_abandonment",
    weight: 2,
    corroborationRequired: true,
    terms: ["not picking them up", "can't take them", "won't take them", "not my week anymore"],
  },
  {
    ruleId: "relocation.imminent",
    category: "possible_imminent_relocation",
    weight: 3,
    terms: [
      "we are moving to",
      "we're moving to",
      "moving out of state",
      "relocating to",
      "moving next week",
      "moving next month",
      "already signed a lease in",
      "starting school in another state",
    ],
  },
  {
    ruleId: "exchange_failure.emergency",
    category: "emergency_exchange_failure",
    weight: 3,
    terms: [
      "refused to hand over",
      "would not hand over",
      "wouldn't hand over",
      "exchange did not happen",
      "exchange didn't happen",
      "missed the exchange",
      "no show for the exchange",
      "locked me out",
      "would not open the door",
      "wouldn't open the door",
    ],
  },
  {
    ruleId: "other.urgent_language",
    category: "other_urgent_safety_concern",
    weight: 2,
    corroborationRequired: true,
    terms: [
      "this is an emergency",
      "emergency situation",
      "someone could get hurt",
      "i am scared",
      "i'm scared",
      "i am afraid of",
      "i'm afraid of",
      "not safe",
    ],
  },
] as const;

export interface SafetySignal {
  category: SafetyAlertCategory;
  triggerRuleIds: string[];
  matchedTermCount: number;
  /** Distinct rules that fired for this category. */
  matchedSignalCount: number;
  confidence: number;
  weakSignal: boolean;
}

export interface TriggerEvaluation {
  engineVersion: string;
  signals: SafetySignal[];
  /** Signals below `MIN_ALERT_CONFIDENCE` or lacking required corroboration. */
  discardedSignals: SafetySignal[];
  evaluatedCharacters: number;
}

/** Max characters scanned per record; keeps evaluation bounded and cheap. */
export const MAX_SCAN_CHARACTERS = 8000;

/**
 * Lowercases and reduces the text to space-separated tokens so phrase matching
 * is punctuation-insensitive. Apostrophes are preserved because several rule
 * terms are contractions.
 */
export function normalizeForMatching(raw: unknown): string {
  const text = String(raw ?? "").slice(0, MAX_SCAN_CHARACTERS).toLowerCase();
  const collapsed = text.replace(/[^a-z0-9']+/g, " ").replace(/\s+/g, " ").trim();
  return collapsed ? ` ${collapsed} ` : "";
}

/** Whole-token phrase containment against pre-normalized, space-padded text. */
export function containsTerm(paddedText: string, term: string): boolean {
  if (!paddedText || !term) return false;
  const normalizedTerm = normalizeForMatching(term).trim();
  if (!normalizedTerm) return false;
  return paddedText.includes(` ${normalizedTerm} `);
}

/**
 * Runs every rule over one record's text and returns per-category signals.
 * Confidence is derived only from weighted rule matches: 4 accumulated weight
 * points saturate at 1.0.
 */
export function evaluateTriggers(
  rawText: unknown,
  rules: readonly SafetyTriggerRule[] = SAFETY_TRIGGER_RULES
): TriggerEvaluation {
  const padded = normalizeForMatching(rawText);
  const evaluatedCharacters = Math.max(0, padded.length - 2);

  const byCategory = new Map<
    SafetyAlertCategory,
    {
      ruleIds: string[];
      termCount: number;
      weight: number;
      strongRuleCount: number;
    }
  >();

  for (const rule of rules) {
    let matchedTerms = 0;
    for (const term of rule.terms) {
      if (containsTerm(padded, term)) matchedTerms += 1;
    }
    if (matchedTerms === 0) continue;

    const bucket = byCategory.get(rule.category) ?? {
      ruleIds: [],
      termCount: 0,
      weight: 0,
      strongRuleCount: 0,
    };
    bucket.ruleIds.push(rule.ruleId);
    bucket.termCount += matchedTerms;
    // Extra terms from the same rule add a fractional bump, never a full weight.
    bucket.weight += rule.weight + Math.min(1, (matchedTerms - 1) * 0.5);
    if (!rule.corroborationRequired) bucket.strongRuleCount += 1;
    byCategory.set(rule.category, bucket);
  }

  const signals: SafetySignal[] = [];
  const discardedSignals: SafetySignal[] = [];

  for (const [category, bucket] of byCategory) {
    const weakSignal = bucket.strongRuleCount === 0 && bucket.ruleIds.length < 2;
    const rawConfidence = Math.min(1, bucket.weight / 4);
    const confidence = clampConfidence(weakSignal ? rawConfidence * 0.5 : rawConfidence);
    const signal: SafetySignal = {
      category,
      triggerRuleIds: [...bucket.ruleIds].sort(),
      matchedTermCount: bucket.termCount,
      matchedSignalCount: bucket.ruleIds.length,
      confidence,
      weakSignal,
    };
    if (confidence >= MIN_ALERT_CONFIDENCE) {
      signals.push(signal);
    } else {
      discardedSignals.push(signal);
    }
  }

  // Deterministic ordering: strongest first, category name as the tiebreaker.
  const byStrength = (a: SafetySignal, b: SafetySignal) =>
    b.confidence - a.confidence || a.category.localeCompare(b.category);
  signals.sort(byStrength);
  discardedSignals.sort(byStrength);

  return {
    engineVersion: SAFETY_ENGINE_VERSION,
    signals,
    discardedSignals,
    evaluatedCharacters,
  };
}
