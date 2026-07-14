import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, rateLimit, AppError } from "@/lib/api";
import { generateSecureToken, hashToken } from "@/lib/password";
import { getEnv, isProduction } from "@/lib/env";
import { writeAuditLog } from "@/lib/audit";

const schema = z.object({
  email: z.string().email(),
});

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    if (!rateLimit(`forgot:${ip}`, 10, 60 * 60_000)) {
      throw new AppError("Too many requests", 429);
    }

    const body = schema.parse(await req.json());
    const email = body.email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });

    // Always return the same message to avoid account enumeration.
    const generic = {
      ok: true,
      message:
        "If an account exists for that email, a password reset link has been prepared.",
    };

    if (!user || !user.active) {
      await writeAuditLog({
        action: "PASSWORD_RESET_REQUESTED",
        entity: "User",
        ipAddress: ip,
        success: true,
        metadata: { email, found: false },
      });
      return jsonOk(generic);
    }

    const env = getEnv();
    const token = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_EXPIRY_HOURS * 60 * 60 * 1000);

    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt,
      },
    });

    const resetUrl = `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`;

    await writeAuditLog({
      userId: user.id,
      action: "PASSWORD_RESET_REQUESTED",
      entity: "User",
      entityId: user.id,
      ipAddress: ip,
      success: true,
      metadata: { email, expiresAt: expiresAt.toISOString() },
    });

    // No email provider in MVP — never return the token in production responses.
    if (!isProduction()) {
      return jsonOk({ ...generic, resetUrl });
    }

    // In production, operators retrieve the one-time link from secure ops tooling / email later.
    console.info(
      `[password-reset] Reset token created for user ${user.id}. Deliver ${resetUrl} via secure channel.`,
    );
    return jsonOk(generic);
  } catch (error) {
    return jsonError(error);
  }
}
