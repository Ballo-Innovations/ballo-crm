// integrations module - Adapter interfaces, registry, mocks.
// Owner: Dev C | Epic: E9 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). The integration log is admin-only (E9-04).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { assertCan } from "@/lib/rbac";

import { summariseLogRow, type IntegrationLogView } from "./service";
import { LOG_TAB_LIMIT } from "./types";

/** The newest IntegrationLog rows, newest first, as the Integrations tab shows them. */
export async function listIntegrationLog(user: SessionUser): Promise<IntegrationLogView[]> {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const rows = await db.integrationLog.findMany({
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: LOG_TAB_LIMIT,
  });
  return rows.map(summariseLogRow);
}
