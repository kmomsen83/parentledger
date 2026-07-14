import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk, AppError } from "@/lib/api";
import { requireSessionUser, requirePermission } from "@/lib/session";
import { writeAuditLog } from "@/lib/audit";
import { canModifyUser } from "@/lib/rbac";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const sessions = await prisma.authSession.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
        sessionToken: true,
      },
    });
    return jsonOk({
      sessions: sessions.map((s) => ({
        id: s.id,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        current: s.sessionToken === user.sessionToken,
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}

const revokeSchema = z.object({
  sessionId: z.string().optional(),
  userId: z.string().optional(),
  revokeAll: z.boolean().optional(),
});

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireSessionUser();
    const body = revokeSchema.parse(await req.json().catch(() => ({})));

    if (body.userId && body.userId !== actor.id) {
      await requirePermission("manageUsers");
      const target = await prisma.user.findUnique({ where: { id: body.userId } });
      if (!target) throw new AppError("User not found", 404);
      if (target.role === "OWNER" && actor.role !== "OWNER") {
        throw new AppError("Cannot revoke owner sessions", 403);
      }
      if (!canModifyUser(actor.role, target.role) && actor.role !== "OWNER") {
        throw new AppError("Forbidden", 403);
      }
      await prisma.authSession.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await writeAuditLog({
        userId: actor.id,
        action: "SESSIONS_REVOKED",
        entity: "User",
        entityId: target.id,
        success: true,
      });
      return jsonOk({ ok: true });
    }

    if (body.revokeAll) {
      await prisma.authSession.updateMany({
        where: {
          userId: actor.id,
          revokedAt: null,
          NOT: { sessionToken: actor.sessionToken },
        },
        data: { revokedAt: new Date() },
      });
      await writeAuditLog({
        userId: actor.id,
        action: "SESSIONS_REVOKED_OTHERS",
        entity: "User",
        entityId: actor.id,
        success: true,
      });
      return jsonOk({ ok: true });
    }

    if (!body.sessionId) throw new AppError("sessionId required");
    const session = await prisma.authSession.findFirst({
      where: { id: body.sessionId, userId: actor.id },
    });
    if (!session) throw new AppError("Session not found", 404);
    await prisma.authSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    await writeAuditLog({
      userId: actor.id,
      action: "SESSION_REVOKED",
      entity: "AuthSession",
      entityId: session.id,
      success: true,
    });
    return jsonOk({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
