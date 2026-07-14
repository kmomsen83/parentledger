import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, AppError, rateLimit } from "@/lib/api";
import { hashToken, hashPassword, strongPasswordSchema } from "@/lib/password";
import { writeAuditLog } from "@/lib/audit";

const acceptSchema = z.object({
  token: z.string().min(20),
  name: z.string().min(1).max(120).optional(),
  password: strongPasswordSchema,
});

export async function GET(req: NextRequest) {
  try {
    const token = req.nextUrl.searchParams.get("token");
    if (!token) throw new AppError("Missing token", 400);
    const invite = await prisma.userInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!invite || invite.revokedAt || invite.acceptedAt || invite.expiresAt < new Date()) {
      throw new AppError("Invitation is invalid or expired", 400, "INVALID_INVITE");
    }
    return jsonOk({
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    if (!rateLimit(`invite-accept:${ip}`, 20, 60 * 60_000)) {
      throw new AppError("Too many attempts", 429);
    }

    const body = acceptSchema.parse(await req.json());
    const invite = await prisma.userInvitation.findUnique({
      where: { tokenHash: hashToken(body.token) },
    });
    if (!invite || invite.revokedAt || invite.acceptedAt || invite.expiresAt < new Date()) {
      throw new AppError("Invitation is invalid or expired", 400, "INVALID_INVITE");
    }

    const existing = await prisma.user.findUnique({ where: { email: invite.email } });
    if (existing) throw new AppError("Account already exists", 409);

    const passwordHash = await hashPassword(body.password);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: invite.email,
          name: body.name || invite.email.split("@")[0],
          passwordHash,
          role: invite.role,
          mustChangePassword: false,
        },
      });
      await tx.userInvitation.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });
      return created;
    });

    await writeAuditLog({
      userId: user.id,
      action: "INVITE_ACCEPTED",
      entity: "User",
      entityId: user.id,
      ipAddress: ip,
      success: true,
      metadata: { role: user.role },
    });

    return jsonOk({ ok: true, email: user.email });
  } catch (error) {
    return jsonError(error);
  }
}
