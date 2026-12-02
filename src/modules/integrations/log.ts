import type { Prisma } from "@prisma/client";

import type { IntegrationLogWriter } from "./types";

/**
 * Default IntegrationLog writer (Prisma) for one organisation's calls. The database client is
 * imported on first use so that modules depending on the registry stay importable in unit tests,
 * which inject their own writer.
 */
export const prismaLogWriter =
  (organisationId: string): IntegrationLogWriter =>
  async (entry) => {
    const { tenantDb } = await import("@/lib/tenant-db");
    const row = await tenantDb(organisationId).integrationLog.create({
      data: {
        adapter: entry.adapter,
        direction: entry.direction,
        status: entry.status,
        payload: toJson(entry.payload),
      },
      select: { id: true },
    });
    return row;
  };

/** Drops undefined values and anything JSON cannot hold, so Prisma accepts the payload. */
export function toJson(value: Record<string, unknown>): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}
