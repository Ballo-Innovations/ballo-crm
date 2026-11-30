import type { Prisma } from "@prisma/client";

import type { IntegrationLogWriter } from "./types";

/**
 * Default IntegrationLog writer (Prisma). The database client is imported on first use so that
 * modules depending on the registry stay importable in unit tests, which inject their own writer.
 */
export const prismaLogWriter: IntegrationLogWriter = async (entry) => {
  const { db } = await import("@/lib/db");
  const row = await db.integrationLog.create({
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
