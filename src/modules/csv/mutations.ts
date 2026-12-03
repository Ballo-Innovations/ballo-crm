// csv module - CSV import of leads. Takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps it with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { loadDefs } from "@/modules/customfields/queries";
import { loadDupRecords } from "@/modules/duplicates/queries";
import { RULE_LABEL, matchesFor } from "@/modules/duplicates/service";
import { resolveLeadOwner } from "@/modules/pipeline/service";
import { getSectors } from "@/modules/sectors/queries";

import { parseCsv, validateLeadRows } from "./service";
import type { LeadImportPreview, LeadImportResult } from "./types";

/** 2,000 rows of leads fit well inside this; anything bigger is not a lead file. */
const importSchema = z.object({
  csv: z.string().max(2_000_000, "The file is too large: keep it under 2 MB."),
});

async function validate(user: SessionUser | null, raw: unknown) {
  const actor = assertCan(user, "records.edit");
  const { csv } = parseInput(importSchema, raw);
  // Sectors are matched against the organisation's own list (E12-15); active custom fields too (E18-03).
  const [sectors, defs] = await Promise.all([
    getSectors(actor),
    loadDefs(tenantDb(actor.organisationId), "LEAD", { activeOnly: true }),
  ]);
  const result = validateLeadRows(parseCsv(csv), sectors, defs);
  if (result.error) throw new AppError("VALIDATION", result.error);
  return { actor, rows: result.rows };
}

/** Parses and validates the file without writing anything, for the preview. */
export async function previewLeadImport(
  user: SessionUser | null,
  raw: unknown,
): Promise<LeadImportPreview> {
  const { actor, rows } = await validate(user, raw);
  const valid = rows.filter((r) => r.data).length;
  // E18-04: rows that look like a lead already here are flagged, not dropped.
  const existing = await loadDupRecords(tenantDb(actor.organisationId), "LEAD");
  const out = rows.map(({ data, ...r }) => {
    if (!data) return r;
    const [match] = matchesFor(
      "LEAD",
      {
        id: `line-${r.line}`,
        title: data.company,
        subtitle: "",
        createdAt: new Date(),
        fields: {},
        email: data.email ?? null,
        phone: data.phone ?? null,
        name: data.company,
      },
      existing,
    );
    return match
      ? {
          ...r,
          duplicateOf: `${match.record.title} (${match.rules.map((k) => RULE_LABEL[k].toLowerCase()).join(", ")})`,
        }
      : r;
  });
  return {
    rows: out,
    valid,
    invalid: rows.length - valid,
    duplicates: out.filter((r) => "duplicateOf" in r && r.duplicateOf).length,
  };
}

/**
 * Creates a lead for every valid row and skips the rest, in one transaction, with one audit
 * entry for the import. Owners follow the add-lead rule: a rep's leads are theirs, a manager's
 * go to the pool.
 */
export async function importLeads(
  user: SessionUser | null,
  raw: unknown,
): Promise<LeadImportResult> {
  const { actor, rows } = await validate(user, raw);
  const valid = rows.flatMap((r) => (r.data ? [r.data] : []));
  const skipped = rows.filter((r) => !r.data).map((r) => ({ line: r.line, errors: r.errors }));
  if (!valid.length) throw new AppError("VALIDATION", "No row in the file can be imported.");
  const ownerId = resolveLeadOwner(actor, undefined, undefined);
  const db = tenantDb(actor.organisationId);
  return withAudit<LeadImportResult>(
    {
      actor,
      entity: "Lead",
      entityId: "csv-import",
      action: "CREATE",
      after: (r: LeadImportResult) => ({
        imported: r.imported,
        skippedLines: r.skipped.map((s) => s.line),
      }),
    },
    async () => {
      const { count } = await db.lead.createMany({
        data: valid.map((lead) => ({ ...lead, ownerId })),
      });
      return { imported: count, skipped };
    },
  );
}
