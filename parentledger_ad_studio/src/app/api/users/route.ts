import { NextRequest } from "next/server";
import { z } from "zod";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, AppError, rateLimit } from "@/lib/api";
import { canInviteRole, canModifyUser } from "@/lib/rbac";
import { requirePermission, requireSessionUser } from "@/lib/session";
import { generateSecureToken, hashToken } from "@/lib/password";
import { getEnv } from "@/lib/env";
import { writeAuditLog } from "@/lib/audit";

export async function GET() {
  try {
    const actor = await requirePermission("inviteUsers");
    const users = await prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        active: true,
        twoFactorEnabled: true,
        mustChangePassword: true,
        lockedUntil: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    const invites = await prisma.userInvitation.findMany({
      where: { acceptedAt: null, revokedAt: null },
      orderBy: { createdAt: "desc" },
      include: { invitedBy: { select: { email: true } } },
    });
    return jsonOk({ users, invites, actorRole: actor.role });
  } catch (error) {
    return jsonError(error);
  }
}

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(["ADMIN", "EDITOR", "VIEWER"]),
  name: z.string().max(120).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requirePermission("inviteUsers");
    if (!rateLimit(`invite:${actor.id}`, 30, 60 * 60_000)) {
      throw new AppError("Too many invites", 429);
    }
    const body = inviteSchema.parse(await req.json());
    const email = body.email.toLowerCase();
    const role = body.role as Role;

    if (!canInviteRole(actor.role, role)) {
      throw new AppError("You cannot invite that role", 403);
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new AppError("A user with that email already exists", 409);

    const env = getEnv();
    const token = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + env.INVITE_EXPIRY_HOURS * 60 * 60 * 1000);

    const invite = await prisma.userInvitation.create({
      data: {
        email,
        role,
        tokenHash: hashToken(token),
        invitedById: actor.id,
        expiresAt,
      },
    });

    const inviteUrl = `${env.APP_URL}/invite?token=${encodeURIComponent(token)}`;

    await writeAuditLog({
      userId: actor.id,
      action: "USER_INVITED",
      entity: "UserInvitation",
      entityId: invite.id,
      success: true,
      metadata: { email, role },
    });

    return jsonOk({
      invite: {
        id: invite.id,
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt,
      },
      inviteUrl,
    });
  } catch (error) {
    return jsonError(error);
  }
}

const patchSchema = z.object({
  userId: z.string().min(1),
  active: z.boolean().optional(),
  role: z.enum(["ADMIN", "EDITOR", "VIEWER"]).optional(),
  revokeSessions: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireSessionUser();
    if (actor.role !== "OWNER" && actor.role !== "ADMIN") {
      throw new AppError("Forbidden", 403);
    }
    const body = patchSchema.parse(await req.json());
    const target = await prisma.user.findUnique({ where: { id: body.userId } });
    if (!target) throw new AppError("User not found", 404);

    if (target.role === "OWNER") {
      throw new AppError("Cannot modify the owner", 403);
    }
    if (!canModifyUser(actor.role, target.role)) {
      throw new AppError("Cannot modify this user", 403);
    }
    if (body.role && !canInviteRole(actor.role, body.role as Role)) {
      throw new AppError("Cannot assign that role", 403);
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: {
        active: body.active,
        role: body.role as Role | undefined,
      },
      select: {
        id: true,
        email: true,
        role: true,
        active: true,
      },
    });

    if (body.revokeSessions || body.active === false) {
      await prisma.authSession.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await writeAuditLog({
      userId: actor.id,
      action: "USER_UPDATED",
      entity: "User",
      entityId: target.id,
      success: true,
      metadata: body,
    });

    return jsonOk({ user: updated });
  } catch (error) {
    return jsonError(error);
  }
}

const revokeInviteSchema = z.object({
  inviteId: z.string().min(1),
});

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requirePermission("inviteUsers");
    const body = revokeInviteSchema.parse(await req.json());
    const invite = await prisma.userInvitation.findUnique({ where: { id: body.inviteId } });
    if (!invite) throw new AppError("Invite not found", 404);
    if (invite.acceptedAt) throw new AppError("Invite already accepted", 400);

    await prisma.userInvitation.update({
      where: { id: invite.id },
      data: { revokedAt: new Date() },
    });

    await writeAuditLog({
      userId: actor.id,
      action: "INVITE_REVOKED",
      entity: "UserInvitation",
      entityId: invite.id,
      success: true,
    });

    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
