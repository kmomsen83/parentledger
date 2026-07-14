import { prisma } from "@/lib/db";
import { DEFAULT_FEATURES } from "@/lib/constants";

/** Shared org brand settings (singleton attached to the OWNER account). */
export async function getOrgBrandSettings() {
  const existing = await prisma.brandSettings.findFirst({
    include: { features: true },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return existing;

  const owner = await prisma.user.findFirst({
    where: { role: "OWNER", active: true },
    orderBy: { createdAt: "asc" },
  });
  if (!owner) return null;

  return prisma.brandSettings.create({
    data: {
      userId: owner.id,
      features: {
        create: DEFAULT_FEATURES.map((f) => ({
          key: f.key,
          label: f.label,
          enabled: true,
        })),
      },
    },
    include: { features: true },
  });
}
