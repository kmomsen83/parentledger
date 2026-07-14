import { describe, expect, it } from "vitest";
import {
  allocateSceneTimings,
  countWords,
  estimateSpokenDurationSeconds,
  isScriptTooLong,
  maxWordsForDuration,
  segmentCaptions,
} from "@/lib/duration";
import { checkMarketingClaims, hasBlockingIssues } from "@/lib/compliance";
import { adConceptsResponseSchema } from "@/lib/schemas";
import { validateUpload } from "@/lib/media/validation";
import { MockAIProvider } from "@/lib/ai/mock-provider";

describe("duration", () => {
  it("counts words", () => {
    expect(countWords("one two three")).toBe(3);
  });

  it("limits words for duration", () => {
    expect(maxWordsForDuration(15)).toBeGreaterThan(20);
    expect(maxWordsForDuration(10)).toBeLessThan(maxWordsForDuration(30));
  });

  it("flags long scripts", () => {
    const long = Array.from({ length: 200 }, () => "word").join(" ");
    expect(isScriptTooLong(long, 10).tooLong).toBe(true);
  });

  it("segments captions", () => {
    const segments = segmentCaptions("First sentence. Second sentence!", 4000);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    expect(segments[0]!.endMs).toBeGreaterThan(segments[0]!.startMs);
  });

  it("allocates scene timings", () => {
    const timings = allocateSceneTimings(4, 450);
    expect(timings).toHaveLength(4);
    expect(timings.reduce((s, t) => s + t.durationFrames, 0)).toBe(450);
  });

  it("estimates spoken duration", () => {
    expect(estimateSpokenDurationSeconds("hello world this is a test", "CALM")).toBeGreaterThan(0);
  });
});

describe("compliance", () => {
  it("blocks guaranteed outcomes and disabled features", () => {
    const findings = checkMarketingClaims({
      text: "We guarantee a court win with our attorney dashboard.",
      enabledFeatures: ["messaging"],
      durationSeconds: 15,
      estimatedSpokenSeconds: 12,
      hasDisclaimer: false,
      hasCta: true,
    });
    expect(hasBlockingIssues(findings)).toBe(true);
    expect(findings.some((f) => f.code === "DISABLED_FEATURE")).toBe(true);
  });
});

describe("AI schema", () => {
  it("validates mock concepts", async () => {
    const ai = new MockAIProvider();
    const concepts = await ai.generateAdConcepts({
      title: "Expense clarity ad",
      campaignGoal: "APP_DOWNLOADS",
      platform: "TIKTOK",
      durationSeconds: 15,
      audience: "Divorced co-parents",
      painPoint: "Unpaid shared expenses",
      creativeFormat: "REAL_USER_STORY",
      tone: "AUTHENTIC",
      selectedMediaIds: [],
      enabledFeatures: ["expenses", "receipt_uploads", "messaging", "custody_calendar"],
      cta: "Download ParentLedger on the App Store or Google Play.",
      disclaimer: "ParentLedger helps organize information and is not a substitute for legal advice.",
      maxWords: 35,
    });
    expect(adConceptsResponseSchema.parse({ concepts }).concepts).toHaveLength(5);
  });
});

describe("file validation", () => {
  it("accepts png", () => {
    expect(
      validateUpload({
        filename: "shot.png",
        mimeType: "image/png",
        sizeBytes: 1024,
      }).ok,
    ).toBe(true);
  });

  it("rejects svg for non-brand", () => {
    const result = validateUpload({
      filename: "x.svg",
      mimeType: "image/svg+xml",
      sizeBytes: 100,
      isBrandAsset: false,
    });
    expect(result.ok).toBe(false);
  });
});

describe("render job transitions", () => {
  const ALLOWED: Record<string, string[]> = {
    QUEUED: ["PREPARING", "CANCELED"],
    PREPARING: ["RENDERING", "FAILED", "CANCELED"],
    RENDERING: ["UPLOADING", "FAILED", "CANCELED"],
    UPLOADING: ["COMPLETED", "FAILED"],
    COMPLETED: [],
    FAILED: [],
    CANCELED: [],
  };

  function canTransition(from: string, to: string) {
    return (ALLOWED[from] ?? []).includes(to);
  }

  it("allows the happy-path queue", () => {
    expect(canTransition("QUEUED", "PREPARING")).toBe(true);
    expect(canTransition("PREPARING", "RENDERING")).toBe(true);
    expect(canTransition("RENDERING", "UPLOADING")).toBe(true);
    expect(canTransition("UPLOADING", "COMPLETED")).toBe(true);
  });

  it("blocks invalid jumps", () => {
    expect(canTransition("QUEUED", "COMPLETED")).toBe(false);
    expect(canTransition("COMPLETED", "RENDERING")).toBe(false);
  });
});

describe("enabled feature enforcement", () => {
  it("blocks disabled feature claims", () => {
    const findings = checkMarketingClaims({
      text: "Use our court export and attorney dashboard today.",
      enabledFeatures: ["messaging", "custody_calendar"],
      durationSeconds: 15,
      estimatedSpokenSeconds: 10,
      hasDisclaimer: true,
      hasCta: true,
    });
    expect(findings.some((f) => f.code === "DISABLED_FEATURE")).toBe(true);
  });

  it("allows enabled feature mentions", () => {
    const findings = checkMarketingClaims({
      text: "Keep messages and your custody calendar organized in ParentLedger. Download ParentLedger on the App Store or Google Play.",
      enabledFeatures: ["messaging", "custody_calendar"],
      durationSeconds: 15,
      estimatedSpokenSeconds: 10,
      hasDisclaimer: true,
      hasCta: true,
    });
    expect(findings.some((f) => f.code === "DISABLED_FEATURE")).toBe(false);
  });
});

describe("password strength", () => {
  it("requires strong passwords", async () => {
    const { strongPasswordSchema } = await import("@/lib/password");
    expect(strongPasswordSchema.safeParse("short").success).toBe(false);
    expect(strongPasswordSchema.safeParse("AdStudioDev123!").success).toBe(true);
  });
});

describe("rbac", () => {
  it("enforces role permissions", async () => {
    const { hasPermission, canInviteRole, canModifyUser } = await import("@/lib/rbac");
    expect(hasPermission("VIEWER", "renderAds")).toBe(false);
    expect(hasPermission("EDITOR", "renderAds")).toBe(true);
    expect(hasPermission("ADMIN", "manageBrand")).toBe(true);
    expect(hasPermission("ADMIN", "manageBilling")).toBe(false);
    expect(canInviteRole("ADMIN", "EDITOR")).toBe(true);
    expect(canInviteRole("ADMIN", "ADMIN")).toBe(false);
    expect(canModifyUser("ADMIN", "OWNER")).toBe(false);
  });
});
