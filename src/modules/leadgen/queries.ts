// leadgen module - review reads (E13-03). The review screen (E13-08) and the lead drawer use
// these. Scoped to what the user may see, inside their organisation only (ADR-005).

import { HANDOVER_LABEL, type HandoverReason } from "@/modules/leadbot/service";
import { sourcesOf } from "@/modules/messages/service";
import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { organisationPlan } from "@/lib/organisation";
import { PLANS, leadAllowance, leadSourcePlanNeeded } from "@/lib/plans";
import { assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import {
  listWebhookSecrets,
  webhookSecretConfig,
} from "@/modules/integrations/webhook-secrets/queries";
import { getLeadProfile } from "@/modules/lead-profile/queries";
import { profileReady } from "@/modules/lead-profile/service";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { listSectorOptions } from "@/modules/sectors/queries";

import { configFields } from "./config-form";
import {
  CONFIDENCE_RANGE,
  SOURCE_PROVIDER,
  enrichedFields,
  nextRunAt,
  readMergeSuggestions,
  readTriage,
  reviewScope,
  sourceInterval,
  sourceLabel,
  sourceSetup,
  sourceSkipReason,
  sourceStatus,
  sourceTemplate,
  usageWindows,
  type SourceSkipReason,
} from "./service";
import { PROSPECTING_KEY, scheduleLabel } from "./sources/prospecting/service";
import { SOURCES, sourceDefinition } from "./sources/registry";
import { JOINABLE_STATUSES } from "./store";
import {
  DEFAULT_THRESHOLD,
  type LeadSourceAdminRow,
  type LeadSourceUsage,
  type LeadSourcesView,
  type SourceRunRow,
} from "./types";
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
    /** E13-16, E16-04: written by the bot or the agent, not a person. */
    automated: boolean;
    /** The sheets and cards an agent answer was written from. */
    sources: { label: string; detail: string; href: string }[];
  }[];
  /** E16-04: the agent passing the conversation to a person, newest first. */
  handovers: { id: string; reasonLabel: string; summary: string; at: Date }[];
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
        select: {
          id: true,
          direction: true,
          body: true,
          sentAt: true,
          channel: true,
          automated: true,
          meta: true,
        },
        orderBy: { sentAt: "asc" },
      },
    },
  });
  if (!lead) return null;
  const handovers = await db.agentHandover.findMany({
    where: { leadId },
    orderBy: { at: "desc" },
    take: 10,
    select: { id: true, reason: true, summary: true, at: true },
  });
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
    messages: lead.messages.map(({ meta, ...m }) => ({
      ...m,
      sources: sourcesOf((meta as { sources?: unknown } | null)?.sources),
    })),
    handovers: handovers.map((h) => ({
      id: h.id,
      reasonLabel: HANDOVER_LABEL[h.reason as HandoverReason] ?? h.reason,
      summary: h.summary,
      at: h.at,
    })),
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
      enrichment: true,
    },
  });
  if (!lead) return null;
  const { enrichment, ...row } = lead;
  return { ...(await toRows(db, [row]))[0]!, triage: readTriage(enrichment) };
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

// ---------- The Lead sources page in Settings (E13-09) ----------

const RUN_FIELDS = {
  id: true,
  sourceKey: true,
  status: true,
  error: true,
  startedAt: true,
  finishedAt: true,
  fetched: true,
  created: true,
  suggested: true,
  merged: true,
  duplicate: true,
  suppressed: true,
  rejected: true,
  searches: true,
  fetches: true,
  aiCalls: true,
  triggeredById: true,
} as const satisfies Prisma.LeadSourceRunSelect;

type RawRun = Prisma.LeadSourceRunGetPayload<{ select: typeof RUN_FIELDS }>;

async function runRows(
  db: TenantClient,
  runs: RawRun[],
): Promise<(SourceRunRow & { sourceKey: string })[]> {
  const ids = [...new Set(runs.map((r) => r.triggeredById).filter((id): id is string => !!id))];
  const names = new Map(
    (await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(
      (u) => [u.id, u.name],
    ),
  );
  return runs.map(({ triggeredById, ...r }) => ({
    ...r,
    triggeredBy: triggeredById ? (names.get(triggeredById) ?? null) : null,
  }));
}

const ZERO_30: LeadSourceAdminRow["last30"] = {
  runs: 0,
  failed: 0,
  fetched: 0,
  created: 0,
  suggested: 0,
  merged: 0,
  duplicate: 0,
  suppressed: 0,
  rejected: 0,
};

async function usageSince(db: TenantClient, since: Date): Promise<LeadSourceUsage> {
  const out = await db.leadSourceRun.aggregate({
    where: { startedAt: { gte: since } },
    _sum: { searches: true, fetches: true, aiCalls: true },
    _count: { _all: true },
  });
  return {
    searches: out._sum.searches ?? 0,
    fetches: out._sum.fetches ?? 0,
    aiCalls: out._sum.aiCalls ?? 0,
    runs: out._count._all,
  };
}

/**
 * Settings, Lead sources (ADMIN only): every registered source with how it stands for the
 * organisation, its settings, last and next run, counts for the last run and 30 days, how to set
 * up a webhook source, the channel accounts connected, and the plan's allowance with this day's
 * and month's use. Only the organisation's own rows are read; no secret is ever returned.
 */
export async function getLeadSourcesView(
  user: SessionUser,
  opts: { now?: Date } = {},
): Promise<LeadSourcesView> {
  assertCan(user, "admin.manage");
  const now = opts.now ?? new Date();
  const db = tenantDb(user.organisationId);
  const since30 = new Date(now.getTime() - 30 * 86_400_000);
  const windows = usageWindows(now);
  const [org, rows, lastRuns, sums, failed, connections, webhooks, today, month] =
    await Promise.all([
      db.organisation.findUniqueOrThrow({
        where: { id: user.organisationId },
        select: { plan: true, slug: true },
      }),
      db.leadSource.findMany({
        select: {
          key: true,
          enabled: true,
          intervalMinutes: true,
          threshold: true,
          config: true,
          lastRunAt: true,
          lastStatus: true,
        },
      }),
      db.leadSourceRun.findMany({
        distinct: ["sourceKey"],
        orderBy: [{ sourceKey: "asc" }, { startedAt: "desc" }],
        select: RUN_FIELDS,
      }),
      db.leadSourceRun.groupBy({
        by: ["sourceKey"],
        where: { startedAt: { gte: since30 } },
        _sum: {
          fetched: true,
          created: true,
          suggested: true,
          merged: true,
          duplicate: true,
          suppressed: true,
          rejected: true,
        },
        _count: { _all: true },
      }),
      db.leadSourceRun.groupBy({
        by: ["sourceKey"],
        where: { startedAt: { gte: since30 }, status: "FAILED" },
        _count: { _all: true },
      }),
      db.channelConnection.findMany({
        select: {
          id: true,
          provider: true,
          label: true,
          externalAccountId: true,
          status: true,
          tokenExpiresAt: true,
          updatedAt: true,
        },
        orderBy: [{ provider: "asc" }, { createdAt: "asc" }],
      }),
      listWebhookSecrets(user).catch(() => null),
      usageSince(db, windows.day),
      usageSince(db, windows.month),
    ]);

  const plan = org.plan;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const last = new Map((await runRows(db, lastRuns)).map((r) => [r.sourceKey, r]));
  const sum30 = new Map(sums.map((s) => [s.sourceKey, s]));
  const failed30 = new Map(failed.map((f) => [f.sourceKey, f._count._all]));
  const webhookOf = (kind: "EMAIL_INBOUND" | "BALLOADS") =>
    webhooks?.webhooks.find((w) => w.kind === kind) ?? null;
  const email = webhookOf("EMAIL_INBOUND");
  const balloads = webhookOf("BALLOADS");
  const connected = new Set(
    connections.filter((c) => c.status !== "DISCONNECTED").map((c) => c.provider),
  );
  const urls = {
    appUrl: webhookSecretConfig().appUrl,
    slug: org.slug,
    emailWebhook: email?.url ?? null,
    smsWebhook: balloads?.url ?? null,
  };

  const sources = SOURCES.map((def): LeadSourceAdminRow => {
    const template = sourceTemplate(def);
    const row = byKey.get(def.key) ?? {
      key: def.key,
      enabled: template.enabled,
      intervalMinutes: null,
      threshold: DEFAULT_THRESHOLD,
      config: template.config as Prisma.JsonValue,
      lastRunAt: null,
      lastStatus: null,
    };
    const provider = SOURCE_PROVIDER[def.key] ?? null;
    const setUp = provider
      ? connected.has(provider)
      : def.key === "email"
        ? !!email && email.source !== "none"
        : def.key === "sms"
          ? !!balloads && balloads.source !== "none"
          : true;
    const status = sourceStatus(def, row, plan, setUp);
    const s = sum30.get(def.key);
    return {
      key: def.key,
      label: def.label,
      channel: def.channel,
      mode: def.mode,
      ticket: def.ticket,
      reviewFirst: def.reviewFirst,
      status,
      planNeeded: status === "NEEDS_UPGRADE" ? PLANS[leadSourcePlanNeeded(def.plan)].name : null,
      enabled: row.enabled,
      intervalMinutes: row.intervalMinutes,
      defaultIntervalMinutes: def.defaultIntervalMinutes,
      threshold: row.threshold,
      config: row.config,
      configFields: configFields(def.configSchema),
      lastRunAt: row.lastRunAt,
      nextRunAt: nextRunAt(def, row, status, now),
      lastRun: last.get(def.key) ?? null,
      last30: s
        ? {
            runs: s._count._all,
            failed: failed30.get(def.key) ?? 0,
            fetched: s._sum.fetched ?? 0,
            created: s._sum.created ?? 0,
            suggested: s._sum.suggested ?? 0,
            merged: s._sum.merged ?? 0,
            duplicate: s._sum.duplicate ?? 0,
            suppressed: s._sum.suppressed ?? 0,
            rejected: s._sum.rejected ?? 0,
          }
        : ZERO_30,
      setup: sourceSetup(def, urls),
      provider,
    };
  });

  return {
    plan,
    planName: PLANS[plan].name,
    allowance: leadAllowance(plan),
    today,
    month,
    sources,
    connections,
  };
}

/** A source's run history, newest first (at most 20), with each run's error. ADMIN only. */
export async function listSourceRuns(user: SessionUser, key: string): Promise<SourceRunRow[]> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const runs = await db.leadSourceRun.findMany({
    where: { sourceKey: key },
    orderBy: { startedAt: "desc" },
    take: 20,
    select: RUN_FIELDS,
  });
  return runRows(db, runs);
}

// ---------- The AI prospector on the Suggested tab (E13-33) ----------

/** What the Suggested tab's Brutus strip shows about the AI prospector. */
export type ProspectorStatus = {
  /** The source is built (always, once E13-33 ships). */
  built: boolean;
  /** Switched on for this organisation: it then also runs on its own on the schedule. */
  enabled: boolean;
  /** Why "Search now" cannot run, if it cannot (the plan, or a missing source). Null when it
   * can. Being switched off is not a reason: searching by hand switches it on. */
  blocked: Exclude<SourceSkipReason, "DISABLED"> | null;
  /** The schedule in words: "Every week". */
  schedule: string;
  lastRunAt: Date | null;
  /** Leads the last finished run suggested; null before the first run. */
  lastFound: number | null;
  /** Whether the lead profile has sectors or phrases to search with. */
  profileReady: boolean;
  /** The lead profile in words, for "What Brutus looks for". */
  profileSummary: {
    sectors: string[];
    places: string[];
    sizes: string[];
    buyerRoles: string[];
    signals: string[];
    searchPhrases: string[];
  };
};

/** The AI prospector's state for the user's organisation. Any signed-in user may read it. */
export async function getProspectorStatus(user: SessionUser): Promise<ProspectorStatus> {
  const db = tenantDb(user.organisationId);
  const def = sourceDefinition(PROSPECTING_KEY);
  const [row, plan, profile, options, lastRun] = await Promise.all([
    db.leadSource.findFirst({
      where: { key: PROSPECTING_KEY },
      select: { key: true, enabled: true, intervalMinutes: true, lastRunAt: true },
    }),
    organisationPlan(user.organisationId),
    getLeadProfile(user.organisationId),
    listSectorOptions(db),
    db.leadSourceRun.findFirst({
      where: { sourceKey: PROSPECTING_KEY, status: { in: ["OK", "FAILED"] } },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true, suggested: true, created: true },
    }),
  ]);
  const state = row ?? {
    key: PROSPECTING_KEY,
    enabled: false,
    intervalMinutes: null,
    lastRunAt: null,
  };
  const reason = plan ? sourceSkipReason(def, { enabled: true }, plan) : "UNKNOWN";
  const nameOf = new Map(options.map((o) => [o.key, o.name]));
  return {
    built: def?.built === true,
    enabled: state.enabled,
    blocked: reason === "DISABLED" ? null : reason,
    schedule: scheduleLabel(def ? sourceInterval(def, state) : null),
    lastRunAt: lastRun?.startedAt ?? state.lastRunAt,
    lastFound: lastRun ? lastRun.suggested + lastRun.created : null,
    profileReady: profileReady(profile),
    profileSummary: {
      sectors: profile.sectors.map((k) => nameOf.get(k) ?? k),
      places: [...profile.towns, ...profile.regions],
      sizes: [...profile.sizeBands],
      buyerRoles: [...profile.buyerRoles],
      signals: [...profile.signals],
      searchPhrases: [...profile.searchPhrases],
    },
  };
}
