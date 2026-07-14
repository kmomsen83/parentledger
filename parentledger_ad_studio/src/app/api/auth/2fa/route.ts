import { NextRequest } from "next/server";
import { z } from "zod";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { requireSessionUser } from "@/lib/session";
import {
  buildOtpauthUrl,
  generateTwoFactorSecret,
  verifyTwoFactorToken,
} from "@/lib/totp";
import { writeAuditLog } from "@/lib/audit";

export async function GET() {
  try {
    const user = await requireSessionUser();
    return jsonOk({
      enabled: (
        await prisma.user.findUnique({
          where: { id: user.id },
          select: { twoFactorEnabled: true },
        })
      )?.twoFactorEnabled,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    const body = z
      .object({
        action: z.enum(["setup", "confirm", "disable"]),
        code: z.string().optional(),
      })
      .parse(await req.json());

    if (body.action === "setup") {
      const secret = generateTwoFactorSecret();
      await prisma.user.update({
        where: { id: user.id },
        data: { twoFactorTempSecret: secret },
      });
      const otpauthUrl = buildOtpauthUrl(user.email, secret);
      const qrDataUrl = await QRCode.toDataURL(otpauthUrl);
      return jsonOk({ secret, otpauthUrl, qrDataUrl });
    }

    if (body.action === "confirm") {
      const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
      if (!dbUser?.twoFactorTempSecret) {
        throw new AppError("Start 2FA setup first", 400);
      }
      if (!body.code || !verifyTwoFactorToken(dbUser.twoFactorTempSecret, body.code)) {
        throw new AppError("Invalid authenticator code", 400);
      }
      await prisma.user.update({
        where: { id: user.id },
        data: {
          twoFactorEnabled: true,
          twoFactorSecret: dbUser.twoFactorTempSecret,
          twoFactorTempSecret: null,
        },
      });
      await writeAuditLog({
        userId: user.id,
        action: "TWO_FACTOR_ENABLED",
        entity: "User",
        entityId: user.id,
        success: true,
      });
      return jsonOk({ enabled: true });
    }

    if (body.action === "disable") {
      const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
      if (
        dbUser?.twoFactorEnabled &&
        (!body.code ||
          !dbUser.twoFactorSecret ||
          !verifyTwoFactorToken(dbUser.twoFactorSecret, body.code))
      ) {
        throw new AppError("Authenticator code required to disable 2FA", 400);
      }
      await prisma.user.update({
        where: { id: user.id },
        data: {
          twoFactorEnabled: false,
          twoFactorSecret: null,
          twoFactorTempSecret: null,
        },
      });
      await writeAuditLog({
        userId: user.id,
        action: "TWO_FACTOR_DISABLED",
        entity: "User",
        entityId: user.id,
        success: true,
      });
      return jsonOk({ enabled: false });
    }

    throw new AppError("Unknown action");
  } catch (error) {
    return jsonError(error);
  }
}
