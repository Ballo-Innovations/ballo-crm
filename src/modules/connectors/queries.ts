// connectors module (E18-06) - reads for Settings, Integrations.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import type { ConnectorRow, ConnectorsView } from "./types";

const SAFE = {
  kind: true,
  active: true,
  channel: true,
  events: true,
  secretLast4: true,
  lastTestedAt: true,
  lastError: true,
} as const;

/** The organisation's chat and accounting connectors, without their secrets. Admins only. */
export async function getConnectors(user: SessionUser): Promise<ConnectorsView> {
  if (!can(user, "admin.manage")) return { allowed: false };
  const db = tenantDb(user.organisationId);
  const [rows, contracts, quotes] = await Promise.all([
    db.connector.findMany({ select: SAFE }),
    db.contract.count({ where: { accountingRef: { not: null } } }),
    db.quote.count({ where: { accountingRef: { not: null } } }),
  ]);
  const pick = (kind: string): ConnectorRow | null => {
    const row = rows.find((r) => r.kind === kind);
    if (!row) return null;
    return {
      active: row.active,
      channel: row.channel,
      events: row.events,
      secretLast4: row.secretLast4,
      lastTestedAt: row.lastTestedAt,
      lastError: row.lastError,
    };
  };
  return {
    allowed: true,
    chatLive: process.env.INTEGRATION_MODE === "live",
    chat: pick("CHAT"),
    accounting: pick("ACCOUNTING"),
    accountingPushed: contracts + quotes,
  };
}
