// csv module - reads for CSV export. Each export goes through the list's own query, so it
// carries the same visibility rules (src/lib/rbac.ts) and the same filters as the screen.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { getOrganisationLocale } from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { listAccounts } from "@/modules/accounts/queries";
import { loadDefs } from "@/modules/customfields/queries";
import { parseListParams } from "@/modules/accounts/service";
import { listBoard, listLeads } from "@/modules/pipeline/queries";
import { parseBoardParams, parseLeadListParams } from "@/modules/pipeline/service";
import { sectorKeys } from "@/modules/sectors/queries";

import { accountsCsv, leadsCsv, opportunitiesCsv } from "./service";
import type { ExportEntity } from "./types";

type Raw = Record<string, string | string[] | undefined>;

/** Every matching row, not one page. */
const ALL = { page: 1, pageSize: 100_000 };

const ENTITY: Record<ExportEntity, string> = {
  leads: "Lead",
  accounts: "Account",
  opportunities: "Opportunity",
};

async function build(user: SessionUser, entity: ExportEntity, raw: Raw) {
  const keys = await sectorKeys(user);
  // E18-03: every active custom field of the record type is a column.
  const db = tenantDb(user.organisationId);
  const { currency } = await getOrganisationLocale(user.organisationId);
  if (entity === "leads") {
    const { rows } = await listLeads(user, { ...parseLeadListParams(raw, keys), ...ALL });
    const defs = await loadDefs(db, "LEAD", { activeOnly: true });
    return { csv: leadsCsv(rows, defs), count: rows.length };
  }
  if (entity === "accounts") {
    const { rows } = await listAccounts(user, { ...parseListParams(raw, keys), ...ALL });
    const defs = await loadDefs(db, "ACCOUNT", { activeOnly: true });
    return { csv: accountsCsv(rows, defs, currency), count: rows.length };
  }
  const { cards, owners } = await listBoard(user, parseBoardParams(raw, keys));
  const defs = await loadDefs(db, "OPPORTUNITY", { activeOnly: true });
  return {
    csv: opportunitiesCsv(cards, new Map(owners.map((o) => [o.id, o.name])), defs, currency),
    count: cards.length,
  };
}

/** The list as CSV, with the list's filters (`raw` is its URL query). Audited as an export. */
export async function exportCsv(user: SessionUser | null, entity: ExportEntity, raw: Raw) {
  const actor = assertCan(user, "records.view");
  return withAudit(
    {
      actor,
      entity: ENTITY[entity],
      entityId: "csv-export",
      action: "EXPORT",
      after: (r: { count: number }) => ({ rows: r.count, filters: raw }),
    },
    () => build(actor, entity, raw),
  );
}
