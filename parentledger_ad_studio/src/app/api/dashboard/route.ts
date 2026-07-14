import { jsonError, jsonOk } from "@/lib/api";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/session";
import { startOfWeek } from "date-fns";

export async function GET() {
  try {
    await requirePermission("viewProjects");
    const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });

    const [total, drafts, rendered, thisWeek, recent] = await Promise.all([
      prisma.adProject.count({ where: { deletedAt: null } }),
      prisma.adProject.count({ where: { deletedAt: null, status: "DRAFT" } }),
      prisma.adProject.count({
        where: { deletedAt: null, status: { in: ["COMPLETE"] } },
      }),
      prisma.adProject.count({
        where: { deletedAt: null, createdAt: { gte: weekStart } },
      }),
      prisma.adProject.findMany({
        where: { deletedAt: null },
        orderBy: { updatedAt: "desc" },
        take: 6,
      }),
    ]);

    return jsonOk({
      stats: { total, drafts, rendered, thisWeek },
      recent,
    });
  } catch (error) {
    return jsonError(error);
  }
}
