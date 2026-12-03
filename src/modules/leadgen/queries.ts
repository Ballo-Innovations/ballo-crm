// leadgen module - review reads (E13-03). The review screen (E13-08) and the lead drawer use
// these. Scoped to what the user may see, inside their organisation only (ADR-005).

import "server-only";

import type { Prisma } from "@prisma/client";

import type { RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { leadReadFilter } from "@/modules/pipeline/queries";

import {
  CONFIDENCE_RANGE,
  enrichedFields,
  readMergeSuggestions,
  reviewScope,
  sourceLabel,
} from "./service";
import { JOINABLE_STATUSES } from "./store";
import type {
  EnrichedField,
  LeadIdentityRow,
  MergeSuggestion,
  MergeTarget,
  ReviewDetail,
  ReviewListParams,
  ReviewListResult,
  ReviewRow,
} from "./types";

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
  messages: {
    id: string;
    direction: "IN" | "OUT";
    body: string;
    sentAt: Date;
    channel: ReviewRow["channel"];
  }[];
  /** Each enriched field with where it came from (spec section 9). */
  enriched: EnrichedField[];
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
        select: { id: true, direction: true, body: true, sentAt: true, channel: true },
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
    enriched: enrichedFields(lead.enrichment),
    mergeSuggestions: suggested.flatMap((s) => {
      const o = byId.get(s.leadId);
      return o ? [{ ...s, company: o.company, contactName: o.contactName }] : [];
    }),
  };
}

// ---------- The review queue on /leads (E13-08) ----------

const REVIEW_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  sourceKey: true,
  channel: true,
  kind: true,
  confidence: true,
  fitScore: true,
  grade: true,
  ownerId: true,
  createdAt: true,
  rejectedReason: true,
  reviewedAt: true,
  evidence: { select: { snippet: true }, orderBy: { capturedAt: "asc" }, take: 1 },
} as const satisfies Prisma.LeadSelect;

type RawReviewRow = Prisma.LeadGetPayload<{ select: typeof REVIEW_FIELDS }>;

async function toRows<T extends RawReviewRow>(
  db: TenantClient,
  rows: T[],
): Promise<
  (Omit<T, "evidence"> & {
    sourceLabel: string | null;
    quote: string | null;
    owner: string | null;
  })[]
> {
  const ids = [...new Set(rows.map((r) => r.ownerId).filter((id): id is string => !!id))];
  const names = new Map(
    (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(
      (u) => [u.id, u.name],
    ),
  );
  return rows.map(({ evidence, ...r }) => ({
    ...r,
    sourceLabel: sourceLabel(r.sourceKey),
    quote: evidence[0]?.snippet ?? null,
    owner: r.ownerId ? (names.get(r.ownerId) ?? null) : null,
  }));
}

/** Every word must appear in the company, the contact name or the email. */
function search(q: string): Prisma.LeadWhereInput[] {
  return q
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const contains = { contains: word, mode: "insensitive" as const };
      return { OR: [{ company: contains }, { contactName: contains }, { email: contains }] };
    });
}

const viewStatus = (view: ReviewListParams["view"]) =>
  view === "rejected" ? ("REJECTED" as const) : ("SUGGESTED" as const);

/**
 * The review queue: suggested (or rejected) leads the user may review, inside their own
 * organisation only. Filters by source, kind, channel and confidence combine (AND across, OR
 * within). Newest first.
 */
export async function listReviewLeads(
  user: RbacUser,
  p: ReviewListParams,
): Promise<ReviewListResult> {
  const db = tenantDb(user.organisationId);
  const base: Prisma.LeadWhereInput = {
    AND: [reviewScope(user), { status: viewStatus(p.view) }],
  };
  const where: Prisma.LeadWhereInput = {
    AND: [
      base,
      ...(p.source.length ? [{ sourceKey: { in: p.source } }] : []),
      ...(p.kind.length ? [{ kind: { in: p.kind } }] : []),
      ...(p.channel.length ? [{ channel: { in: p.channel } }] : []),
      ...(p.confidence.length
        ? [{ OR: p.confidence.map((b) => ({ confidence: CONFIDENCE_RANGE[b] })) }]
        : []),
      ...search(p.q),
    ],
  };
  const [total, grandTotal, keys] = await Promise.all([
    db.lead.count({ where }),
    db.lead.count({ where: base }),
    db.lead.findMany({
      where: { AND: [base, { sourceKey: { not: null } }] },
      distinct: ["sourceKey"],
      select: { sourceKey: true },
    }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / p.pageSize));
  const page = Math.min(p.page, pageCount);
  const rows = await db.lead.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * p.pageSize,
    take: p.pageSize,
    select: REVIEW_FIELDS,
  });
  const sources = keys
    .map((k) => k.sourceKey)
    .filter((k): k is string => !!k)
    .map((key) => ({ key, label: sourceLabel(key) ?? key }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return { rows: await toRows(db, rows), total, grandTotal, page, pageCount, sources };
}

/** How many suggestions wait for this user: the count on the Suggested tab. */
export async function countSuggested(user: RbacUser): Promise<number> {
  return tenantDb(user.organisationId).lead.count({
    where: { AND: [reviewScope(user), { status: "SUGGESTED" }] },
  });
}

/** One queued (suggested or rejected) lead for the drawer; null when it is not the user's to review. */
export async function getReviewLead(user: RbacUser, id: string): Promise<ReviewDetail | null> {
  const db = tenantDb(user.organisationId);
  const lead = await db.lead.findFirst({
    where: { AND: [reviewScope(user), { id, status: { in: ["SUGGESTED", "REJECTED"] } }] },
    select: {
      ...REVIEW_FIELDS,
      email: true,
      phone: true,
      notes: true,
      campaign: true,
      status: true,
    },
  });
  if (!lead) return null;
  return (await toRows(db, [lead]))[0]!;
}

/**
 * Open leads a suggestion can be merged into: ones the user may change, found by company,
 * contact or email, not the lead itself. At most eight.
 */
export async function searchMergeTargets(
  user: RbacUser,
  leadId: string,
  q: string,
): Promise<MergeTarget[]> {
  const db = tenantDb(user.organisationId);
  const words = q.trim().slice(0, 100);
  return db.lead.findMany({
    where: {
      AND: [
        reviewScope(user),
        { id: { not: leadId }, status: { in: [...JOINABLE_STATUSES] } },
        ...search(words),
      ],
    },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 8,
    select: { id: true, company: true, contactName: true, status: true },
  });
}
