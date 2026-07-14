import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, rateLimit, AppError } from "@/lib/api";
import { verifyPassword } from "@/lib/password";
import { writeAuditLog } from "@/lib/audit";

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    if (!rateLimit(`precheck:${ip}`, 30, 15 * 60_000)) {
      throw new AppError("Too many attempts", 429, "RATE_LIMITED");
    }

    const body = schema.parse(await req.json());
    const email = body.email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email } });

    if (!user || !user.active) {
      await writeAuditLog({
        action: "LOGIN_PRECHECK_FAILED",
        entity: "User",
        ipAddress: ip,
        success: false,
        metadata: { email },
      });
      return jsonOk({ ok: false });
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      return jsonOk({
        ok: false,
        locked: true,
        lockedUntil: user.lockedUntil.toISOString(),
      });
    }

    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      return jsonOk({ ok: false });
    }

    return jsonOk({
      ok: true,
      requires2FA: user.twoFactorEnabled,
      mustChangePassword: user.mustChangePassword,
    });
  } catch (error) {
    return jsonError(error);
  }
}
