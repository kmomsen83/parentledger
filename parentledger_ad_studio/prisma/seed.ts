import { PrismaClient, type Role } from "@prisma/client";
import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_FEATURES, TEMPLATE_DEFS } from "../src/lib/constants";
import {
  generateTempPassword,
  hashPassword,
  strongPasswordSchema,
} from "../src/lib/password";

const prisma = new PrismaClient();

function requireEnvEmail(name: string): string {
  const value = (process.env[name] || "").trim().toLowerCase();
  if (!value) {
    throw new Error(`${name} is required for seeding the initial owner account.`);
  }
  return value;
}

async function ensureUser(input: {
  email: string;
  role: Role;
  password: string;
  name: string;
  mustChangePassword?: boolean;
}) {
  const passwordHash = await hashPassword(input.password);
  return prisma.user.upsert({
    where: { email: input.email },
    update: {
      passwordHash,
      role: input.role,
      active: true,
      name: input.name,
      mustChangePassword: input.mustChangePassword ?? false,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
    create: {
      email: input.email,
      name: input.name,
      passwordHash,
      role: input.role,
      mustChangePassword: input.mustChangePassword ?? false,
    },
  });
}

async function main() {
  const isProduction =
    process.env.NODE_ENV === "production" &&
    (process.env.APP_URL || "").startsWith("https://") &&
    !/localhost|127\.0\.0\.1/.test(process.env.APP_URL || "");
  const ownerEmail = requireEnvEmail("INITIAL_OWNER_EMAIL");

  let ownerPassword = (process.env.INITIAL_OWNER_TEMP_PASSWORD || "").trim();
  let generatedOwnerPassword = false;
  if (!ownerPassword) {
    ownerPassword = generateTempPassword();
    generatedOwnerPassword = true;
  } else {
    const parsed = strongPasswordSchema.safeParse(ownerPassword);
    if (!parsed.success) {
      throw new Error(
        `INITIAL_OWNER_TEMP_PASSWORD is too weak: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      );
    }
  }

  const user = await ensureUser({
    email: ownerEmail,
    role: "OWNER",
    password: ownerPassword,
    name: "ParentLedger Owner",
    mustChangePassword: generatedOwnerPassword,
  });

  if (generatedOwnerPassword) {
    console.log("============================================================");
    console.log("INITIAL OWNER CREATED");
    console.log(`Email: ${ownerEmail}`);
    console.log(`One-time temporary password: ${ownerPassword}`);
    console.log("Store this password securely and change it after first login.");
    console.log("This password is NOT written to any project file.");
    console.log("============================================================");
  } else {
    console.log(`Owner upserted for ${ownerEmail} using INITIAL_OWNER_TEMP_PASSWORD.`);
  }

  // Development-only admin (never in production)
  if (!isProduction && process.env.ALLOW_DEV_ADMIN === "true") {
    const devEmail = (process.env.DEV_ADMIN_EMAIL || "").trim().toLowerCase();
    const devPassword = (process.env.DEV_ADMIN_PASSWORD || "").trim();
    if (!devEmail || !devPassword) {
      throw new Error("ALLOW_DEV_ADMIN=true requires DEV_ADMIN_EMAIL and DEV_ADMIN_PASSWORD");
    }
    const parsed = strongPasswordSchema.safeParse(devPassword);
    if (!parsed.success) {
      throw new Error(
        `DEV_ADMIN_PASSWORD is too weak: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
      );
    }
    await ensureUser({
      email: devEmail,
      role: "ADMIN",
      password: devPassword,
      name: "Dev Admin",
      mustChangePassword: false,
    });
    console.log(`Development admin upserted for ${devEmail}`);
  } else if (isProduction && (process.env.DEV_ADMIN_EMAIL || process.env.ALLOW_DEV_ADMIN === "true")) {
    throw new Error("DEV_ADMIN_* / ALLOW_DEV_ADMIN must not be enabled in production");
  }

  const brand = await prisma.brandSettings.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      brandName: "ParentLedger",
      productDescription:
        "Keep your co-parenting schedule, messages, expenses, documents, and important events organized in one place.",
      primaryCta: "Download ParentLedger on the App Store or Google Play.",
      defaultDisclaimer:
        "ParentLedger helps organize information and is not a substitute for legal advice.",
      features: {
        create: DEFAULT_FEATURES.map((f) => ({
          key: f.key,
          label: f.label,
          enabled: true,
        })),
      },
    },
    include: { features: true },
  });

  if (brand.features.length === 0) {
    await prisma.featureFlag.createMany({
      data: DEFAULT_FEATURES.map((f) => ({
        brandSettingsId: brand.id,
        key: f.key,
        label: f.label,
        enabled: true,
      })),
    });
  }

  for (const template of TEMPLATE_DEFS) {
    await prisma.templateDefinition.upsert({
      where: { key: template.key },
      update: {
        name: template.name,
        description: template.description,
        compositionId: template.compositionId,
        active: true,
      },
      create: {
        key: template.key,
        name: template.name,
        description: template.description,
        compositionId: template.compositionId,
      },
    });
  }

  const captionStyles = [
    ["CLEAN_WHITE", "Clean White"],
    ["PARENTLEDGER_BLUE", "ParentLedger Blue"],
    ["BOLD_CREATOR", "Bold Creator"],
    ["MINIMAL_LOWER_THIRD", "Minimal Lower Third"],
    ["HIGHLIGHTED_KEYWORDS", "Highlighted Keywords"],
    ["TEXT_MESSAGE_STYLE", "Text Message Style"],
  ] as const;

  for (const [key, name] of captionStyles) {
    await prisma.captionStyleDefinition.upsert({
      where: { key },
      update: { name },
      create: {
        key,
        name,
        description: `${name} caption style for vertical video`,
      },
    });
  }

  const rules = [
    {
      key: "no-guarantees",
      pattern: "guarantee",
      severity: "BLOCKING" as const,
      message: "Do not claim guaranteed outcomes.",
    },
    {
      key: "no-legal-advice",
      pattern: "legal advice",
      severity: "BLOCKING" as const,
      message: "Do not claim ParentLedger provides legal advice.",
    },
    {
      key: "no-evil-parent",
      pattern: "evil|narcissist",
      severity: "WARNING" as const,
      message: "Avoid inflammatory accusations.",
    },
  ];

  for (const rule of rules) {
    await prisma.complianceRule.upsert({
      where: { key: rule.key },
      update: rule,
      create: rule,
    });
  }

  // Placeholder fictional media assets (SVG brand mark)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" rx="96" fill="#1B4F72"/><text x="50%" y="54%" text-anchor="middle" fill="white" font-size="72" font-family="Arial">PL</text></svg>`;
  const logoKey = `users/${user.id}/uploads/seed-logo.svg`;
  let objectPath = logoKey;
  let storageProvider: "LOCAL" | "SUPABASE" = "LOCAL";
  let bucketName: string | null = "local";

  if (process.env.NODE_ENV !== "production") {
    // Local seed only — never mkdir /app/storage in production.
    const mediaRoot = path.resolve(
      process.cwd(),
      process.env.LOCAL_MEDIA_DIRECTORY || "./storage/media",
    );
    await fs.mkdir(path.join(mediaRoot, path.dirname(logoKey)), { recursive: true });
    await fs.writeFile(path.join(mediaRoot, logoKey), svg);
  } else if (
    process.env.STORAGE_PROVIDER === "supabase" ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY
  ) {
    const { getStorageProvider } = await import("../src/lib/storage");
    const storage = getStorageProvider();
    const uploaded = await storage.uploadFile(
      logoKey,
      Buffer.from(svg),
      "image/svg+xml",
    );
    objectPath = uploaded.objectPath;
    storageProvider = uploaded.storageProvider === "supabase" ? "SUPABASE" : "LOCAL";
    bucketName = uploaded.bucketName;
  }

  const existingLogo = await prisma.mediaAsset.findFirst({
    where: { userId: user.id, originalName: "parentledger-logo.svg" },
  });
  if (!existingLogo) {
    await prisma.mediaAsset.create({
      data: {
        userId: user.id,
        filename: "seed-logo.svg",
        originalName: "parentledger-logo.svg",
        mimeType: "image/svg+xml",
        extension: ".svg",
        sizeBytes: Buffer.byteLength(svg),
        storageKey: objectPath,
        objectPath,
        storageProvider,
        bucketName,
        category: "LOGOS",
        isBrandAsset: true,
        redacted: true,
        description: "Fictional ParentLedger logo placeholder",
        tags: { create: [{ tag: "brand" }, { tag: "seed" }] },
      },
    });
  }

  const sampleProjects = [
    {
      title: "Schedule change clarity",
      painPoint: "Confusing schedule changes",
      templateKey: "custody-calendar",
      creativeFormat: "REAL_USER_STORY" as const,
    },
    {
      title: "Shared expense proof",
      painPoint: "Unpaid shared expenses",
      templateKey: "expense-receipt",
      creativeFormat: "PROBLEM_SOLUTION" as const,
    },
    {
      title: "Message record calm",
      painPoint: "Arguments buried in text messages",
      templateKey: "message-conflict",
      creativeFormat: "TEXT_MESSAGE_SCENARIO" as const,
    },
  ];

  for (const sample of sampleProjects) {
    const exists = await prisma.adProject.findFirst({
      where: { userId: user.id, title: sample.title },
      include: { concepts: true },
    });
    if (exists) {
      if (exists.concepts.length === 0) {
        await prisma.adConcept.create({
          data: {
            projectId: exists.id,
            title: `${sample.title} — primary concept`,
            firstScreenHook: exists.hook || "I needed one place for all of it.",
            voiceoverScript:
              exists.voiceoverScript ||
              "I needed one place for all of it. ParentLedger keeps the schedule, messages, and shared expenses organized. Download ParentLedger on the App Store or Google Play.",
            scenePlan: [
              {
                order: 1,
                type: "HOOK",
                description: "Relatable opening",
                onScreenText: exists.hook || "I needed one place for all of it.",
                recommendedScreenshot: "app home",
                visualMovement: "slow zoom",
              },
              {
                order: 2,
                type: "SCREENSHOT",
                description: "Show organized ParentLedger screen",
                onScreenText: "All in one place",
                recommendedScreenshot: sample.painPoint,
                visualMovement: "soft pan",
              },
              {
                order: 3,
                type: "CTA",
                description: "Download CTA",
                onScreenText: "Download ParentLedger",
                recommendedScreenshot: "app store badge",
                visualMovement: "fade",
              },
            ],
            onScreenTextByScene: [
              exists.hook || "I needed one place for all of it.",
              "All in one place",
              "Download ParentLedger",
            ],
            recommendedScreenshots: ["calendar", "messages", "expenses"],
            visualMovement: ["zoom", "pan", "fade"],
            cta: exists.cta || "Download ParentLedger on the App Store or Google Play.",
            socialCaption:
              exists.socialCaption || "Keeping co-parenting details organized in one calm place.",
            hashtags: exists.hashtags.length ? exists.hashtags : ["#ParentLedger", "#CoParenting"],
            estimatedSpokenDuration: 12,
            emotionalAngle: "Relief",
            whyItMayPerform: "Opens with a lived frustration and resolves into a clear product habit.",
            complianceWarnings: [],
            selected: true,
            rawJson: { seeded: true },
          },
        });
      }
      continue;
    }
    const project = await prisma.adProject.create({
      data: {
        userId: user.id,
        title: sample.title,
        campaignGoal: "APP_DOWNLOADS",
        platform: "UNIVERSAL_VERTICAL",
        durationSeconds: 15,
        audience: "Divorced co-parents",
        painPoint: sample.painPoint,
        creativeFormat: sample.creativeFormat,
        tone: "AUTHENTIC",
        templateKey: sample.templateKey,
        status: "DRAFT",
        hook: "I needed one place for all of it.",
        voiceoverScript:
          "I needed one place for all of it. ParentLedger keeps the schedule, messages, and shared expenses organized. Download ParentLedger on the App Store or Google Play.",
        cta: "Download ParentLedger on the App Store or Google Play.",
        socialCaption: "Keeping co-parenting details organized in one calm place.",
        hashtags: ["#ParentLedger", "#CoParenting"],
        concepts: {
          create: [
            {
              title: `${sample.title} — primary concept`,
              firstScreenHook: "I needed one place for all of it.",
              voiceoverScript:
                "I needed one place for all of it. ParentLedger keeps the schedule, messages, and shared expenses organized. Download ParentLedger on the App Store or Google Play.",
              scenePlan: [
                {
                  order: 1,
                  type: "HOOK",
                  description: "Relatable opening",
                  onScreenText: "I needed one place for all of it.",
                  recommendedScreenshot: "app home",
                  visualMovement: "slow zoom",
                },
                {
                  order: 2,
                  type: "SCREENSHOT",
                  description: "Show organized ParentLedger screen",
                  onScreenText: "All in one place",
                  recommendedScreenshot: sample.painPoint,
                  visualMovement: "soft pan",
                },
                {
                  order: 3,
                  type: "CTA",
                  description: "Download CTA",
                  onScreenText: "Download ParentLedger",
                  recommendedScreenshot: "app store badge",
                  visualMovement: "fade",
                },
              ],
              onScreenTextByScene: [
                "I needed one place for all of it.",
                "All in one place",
                "Download ParentLedger",
              ],
              recommendedScreenshots: ["calendar", "messages", "expenses"],
              visualMovement: ["zoom", "pan", "fade"],
              cta: "Download ParentLedger on the App Store or Google Play.",
              socialCaption: "Keeping co-parenting details organized in one calm place.",
              hashtags: ["#ParentLedger", "#CoParenting"],
              estimatedSpokenDuration: 12,
              emotionalAngle: "Relief",
              whyItMayPerform:
                "Opens with a lived frustration and resolves into a clear product habit.",
              complianceWarnings: [],
              selected: true,
              rawJson: { seeded: true },
            },
            {
              title: `${sample.title} — alternate angle`,
              firstScreenHook: "No more guessing who paid for what.",
              voiceoverScript:
                "No more guessing who paid for what. I keep shared expenses and receipts in ParentLedger so everything is clear. Download ParentLedger on the App Store or Google Play.",
              scenePlan: [
                {
                  order: 1,
                  type: "HOOK",
                  description: "Expense friction",
                  onScreenText: "No more guessing",
                  recommendedScreenshot: "expense list",
                  visualMovement: "cut-in",
                },
                {
                  order: 2,
                  type: "FEATURE_CARD",
                  description: "Feature proof",
                  onScreenText: "Tracked and dated",
                  recommendedScreenshot: "receipt upload",
                  visualMovement: "slide",
                },
                {
                  order: 3,
                  type: "CTA",
                  description: "CTA",
                  onScreenText: "Download ParentLedger",
                  recommendedScreenshot: "store",
                  visualMovement: "fade",
                },
              ],
              onScreenTextByScene: ["No more guessing", "Tracked and dated", "Download ParentLedger"],
              recommendedScreenshots: ["expenses", "receipts"],
              visualMovement: ["cut", "slide", "fade"],
              cta: "Download ParentLedger on the App Store or Google Play.",
              socialCaption: "Shared expenses, clearly organized.",
              hashtags: ["#ParentLedger", "#SharedExpenses"],
              estimatedSpokenDuration: 11,
              emotionalAngle: "Clarity",
              whyItMayPerform: "Speaks directly to money friction without blaming anyone.",
              complianceWarnings: [],
              selected: false,
              rawJson: { seeded: true },
            },
          ],
        },
      },
    });
    void project;
  }

  await prisma.promptVersion.upsert({
    where: { key_version: { key: "system", version: 1 } },
    update: { active: true },
    create: {
      key: "system",
      version: 1,
      content: "ParentLedger authentic co-parent creative system prompt v1",
      active: true,
    },
  });

  console.log("Seed complete.");
  console.log(`Owner login email comes from INITIAL_OWNER_EMAIL env (not hardcoded).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
