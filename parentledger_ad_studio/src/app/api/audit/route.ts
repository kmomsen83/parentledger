import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError, jsonOk } from "@/lib/api";
import { requirePermission } from "@/lib/session";

export async function GET(req: NextRequest) {
  try {
    await requirePermission("viewAuditLogs");
    const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || 50), 200);
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { user: { select: { email: true, role: true } } },
    });
    return jsonOk({ logs });
  } catch (error) {
    return jsonError(error);
  }
}
