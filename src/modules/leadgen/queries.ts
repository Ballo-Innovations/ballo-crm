// leadgen module - review reads (E13-03). The review screen (E13-08) and the lead drawer use
// these. Scoped to what the user may see, inside their organisation only (ADR-005).

import "server-only";

import type { RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { leadReadFilter } from "@/modules/pipeline/queries";

import { readMergeSuggestions } from "./service";
import { JOINABLE_STATUSES } from "./store";
import type { LeadIdentityRow, MergeSuggestion } from "./types";

export type LeadReview = {
  identities: LeadIdentityRow[];
  /** Open leads that look like the same person: a merge is suggested, never done. */
  mergeSuggestions: (MergeSuggestion & { company: string; contactName: string })[];
  evidence: {
    id: string;
    url: string | null;
    title: string | null;
    snippet: string;
    kind: string;
    capturedAt: Date;
  }[];
  messages: { id: string; direction: "IN" | "OUT"; body: string; sentAt: Date }[];
};

/** The lead's channel ids, evidence, messages and look-alike leads; null when not visible. */
export async function getLeadReview(user: RbacUser, leadId: string): Promise<LeadReview | null> {
  const db = tenantDb(user.organisationId);
  const scope = await leadReadFilter(user);
  const lead = await db.lead.findFirst({
    where: { AND: [scope, { id: leadId }] },
    select: {
      enrichment: true,
      identities: { select: { id: true, kind: true, value: true }, orderBy: { createdAt: "asc" } },
      evidence: {
        select: { id: true, url: true, title: true, snippet: true, kind: true, capturedAt: true },
        orderBy: { capturedAt: "asc" },
      },
      messages: {
        select: { id: true, direction: true, body: true, sentAt: true },
        orderBy: { sentAt: "asc" },
      },
    },
  });
  if (!lead) return null;
  const suggested = readMergeSuggestions(lead.enrichment);
  const others = suggested.length
    ? await db.lead.findMany({
        where: {
          AND: [
            scope,
            {
              id: { in: suggested.map((s) => s.leadId) },
              status: { in: [...JOINABLE_STATUSES] },
            },
          ],
        },
        select: { id: true, company: true, contactName: true },
      })
    : [];
  const byId = new Map(others.map((o) => [o.id, o]));
  return {
    identities: lead.identities,
    evidence: lead.evidence,
    messages: lead.messages,
    mergeSuggestions: suggested.flatMap((s) => {
      const o = byId.get(s.leadId);
      return o ? [{ ...s, company: o.company, contactName: o.contactName }] : [];
    }),
  };
}
