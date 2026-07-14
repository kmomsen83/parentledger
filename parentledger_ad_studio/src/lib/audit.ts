import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

export async function writeAuditLog(input: {
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  success?: boolean;
  metadata?: Record<string, unknown> | null;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        success: input.success ?? true,
        metadata: (input.metadata ?? undefined) as
          | import("@prisma/client").Prisma.InputJsonValue
          | undefined,
      },
    });
  } catch (error) {
    logger.error("Failed to write audit log", {
      error: error instanceof Error ? error.message : "unknown",
      action: input.action,
    });
  }
}
