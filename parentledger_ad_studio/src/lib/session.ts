import type { Role } from "@prisma/client";
import { auth } from "@/lib/auth";
import { AppError } from "@/lib/api";
import { hasPermission, type Permission } from "@/lib/rbac";
import { prisma } from "@/lib/db";

export type SessionUser = {
  id: string;
  email: string;
  name?: string | null;
  role: Role;
  sessionToken: string;
  mustChangePassword?: boolean;
};

export async function requireSessionUser(): Promise<SessionUser> {
  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.role || !user.sessionToken) {
    throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
  }

  const dbSession = await prisma.authSession.findUnique({
    where: { sessionToken: user.sessionToken },
  });
  if (
    !dbSession ||
    dbSession.revokedAt ||
    dbSession.expiresAt < new Date() ||
    dbSession.userId !== user.id
  ) {
    throw new AppError("Session expired", 401, "SESSION_EXPIRED");
  }

  const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
  if (!dbUser || !dbUser.active) {
    throw new AppError("Unauthorized", 401, "UNAUTHORIZED");
  }

  return {
    id: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    role: dbUser.role,
    sessionToken: user.sessionToken,
    mustChangePassword: dbUser.mustChangePassword,
  };
}

export async function requirePermission(permission: Permission): Promise<SessionUser> {
  const user = await requireSessionUser();
  if (!hasPermission(user.role, permission)) {
    throw new AppError("Forbidden", 403, "FORBIDDEN");
  }
  return user;
}
