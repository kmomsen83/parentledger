import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, rateLimit, AppError } from "@/lib/api";
import { hashToken, hashPassword, strongPasswordSchema } from "@/lib/password";
import { writeAuditLog } from "@/lib/audit";

const schema = z.object({
  token: z.string().min(20),
  password: strongPasswordSchema,
});

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    if (!rateLimit(`reset:${ip}`, 20, 60 * 60_000)) {
      throw new AppError("Too many requests", 429);
    }

    const body = schema.parse(await req.json());
    const tokenHash = hashToken(body.token);
    const record = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new AppError("Reset link is invalid or expired", 400, "INVALID_TOKEN");
    }

    const passwordHash = await hashPassword(body.password);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: record.userId },
        data: {
          passwordHash,
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      prisma.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      prisma.authSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await writeAuditLog({
      userId: record.userId,
      action: "PASSWORD_RESET_COMPLETED",
      entity: "User",
      entityId: record.userId,
      ipAddress: ip,
      success: true,
    });

    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
