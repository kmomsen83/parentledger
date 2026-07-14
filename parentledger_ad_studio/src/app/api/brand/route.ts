import { NextRequest } from "next/server";
import { z } from "zod";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requirePermission, requireSessionUser } from "@/lib/session";
import { getOrgBrandSettings } from "@/lib/brand";
import { writeAuditLog } from "@/lib/audit";

const brandSchema = z.object({
  brandName: z.string().min(1),
  productDescription: z.string().min(1),
  website: z.string().url(),
  appStoreUrl: z.string().url(),
  googlePlayUrl: z.string().url(),
  primaryCta: z.string().min(1),
  primaryColor: z.string().min(4),
  secondaryColor: z.string().min(4),
  accentColor: z.string().min(4),
  fontFamily: z.string().min(1),
  defaultDisclaimer: z.string().min(1),
  defaultVoiceId: z.string().optional().nullable(),
  defaultDuration: z.number().int().positive(),
  defaultPlatform: z.enum([
    "TIKTOK",
    "INSTAGRAM_REELS",
    "FACEBOOK_REELS",
    "YOUTUBE_SHORTS",
    "UNIVERSAL_VERTICAL",
  ]),
  defaultCaptionStyle: z.enum([
    "CLEAN_WHITE",
    "PARENTLEDGER_BLUE",
    "BOLD_CREATOR",
    "MINIMAL_LOWER_THIRD",
    "HIGHLIGHTED_KEYWORDS",
    "TEXT_MESSAGE_STYLE",
  ]),
  features: z.array(z.object({ key: z.string(), enabled: z.boolean() })),
});

export async function GET() {
  try {
    await requireSessionUser();
    const brand = await getOrgBrandSettings();
    if (!brand) throw new AppError("Brand settings not configured", 404);
    return jsonOk({ brand });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requirePermission("manageBrand");
    const body = brandSchema.parse(await req.json());
    const existing = await getOrgBrandSettings();
    if (!existing) throw new AppError("Brand settings not found", 404);

    const brand = await prisma.brandSettings.update({
      where: { id: existing.id },
      data: {
        brandName: body.brandName,
        productDescription: body.productDescription,
        website: body.website,
        appStoreUrl: body.appStoreUrl,
        googlePlayUrl: body.googlePlayUrl,
        primaryCta: body.primaryCta,
        primaryColor: body.primaryColor,
        secondaryColor: body.secondaryColor,
        accentColor: body.accentColor,
        fontFamily: body.fontFamily,
        defaultDisclaimer: body.defaultDisclaimer,
        defaultVoiceId: body.defaultVoiceId,
        defaultDuration: body.defaultDuration,
        defaultPlatform: body.defaultPlatform,
        defaultCaptionStyle: body.defaultCaptionStyle,
      },
      include: { features: true },
    });

    for (const feature of body.features) {
      await prisma.featureFlag.updateMany({
        where: { brandSettingsId: brand.id, key: feature.key },
        data: { enabled: feature.enabled },
      });
    }

    const refreshed = await prisma.brandSettings.findUnique({
      where: { id: brand.id },
      include: { features: true },
    });

    await writeAuditLog({
      userId: user.id,
      action: "BRAND_SETTINGS_UPDATED",
      entity: "BrandSettings",
      entityId: brand.id,
      success: true,
    });

    return jsonOk({ brand: refreshed });
  } catch (error) {
    return jsonError(error);
  }
}
