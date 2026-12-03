// leadgen module - running one lead source for one organisation (E13-04). Reads the
// organisation's LeadSource row, skips a source that may not run, runs it, passes every item
// through ingestLead and writes a LeadSourceRun with the counts, the use and any error.
// Everything goes through the organisation's tenant client (ADR-005). Never throws.

import "server-only";

import { createHash } from "node:crypto";

import type { Plan, Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { leadAllowance } from "@/lib/plans";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { fetchPage } from "@/modules/integrations/web/fetch-page";
import { webSearch, type WebSearch } from "@/modules/integrations/web/search";
import type { FetchResult } from "@/modules/integrations/web/types";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import type { IntakeItem, IntakeOutcome } from "@/modules/pipeline/intake/types";

import {
  runError,
  runStatus,
  skipMessage,
  sourceSkipReason,
  sourceTemplates,
  tallyOutcomes,
  ZERO_COUNTS,
  type RunCounts,
  type SourceSkipReason,
} from "./service";
import { sourceDefinition } from "./sources/registry";
import type { AnySourceDefinition, SourceContext, UsageCounter } from "./sources/types";
import type { Steps } from "./steps/types";

/** What a run did; the run-now route returns it. */
export type SourceRunResult = RunCounts &
  UsageCounter & {
    key: string;
    /** The LeadSourceRun written; null only when even that could not be written. */
    runId: string | null;
    status: "OK" | "FAILED" | "SKIPPED";
    /** Set when the source was skipped. */
    skipped: SourceSkipReason | null;
    error: string | null;
  };

/** Replaceable parts, for tests. The app uses the defaults. */
export type RunnerDeps = {
  definition: (key: string) => AnySourceDefinition | undefined;
  search: (organisationId: string) => WebSearch;
  fetch: (organisationId: string, url: string) => Promise<FetchResult>;
  mode: () => "mock" | "live";
  steps?: Steps;
};

const DEFAULT_DEPS: RunnerDeps = {
  definition: sourceDefinition,
  search: webSearch,
  fetch: fetchPage,
  mode: () => getEnv().INTEGRATION_MODE,
};

/**
 * Creates the organisation's LeadSource rows that are missing, from each source's template
 * (built webhook channels on, the rest off). Existing rows are left as they are. Used when an
 * organisation is created, by the seed's twin in prisma/, and before a run.
 */
export async function ensureLeadSources(db: TenantClient): Promise<number> {
  const out = await db.leadSource.createMany({
    data: sourceTemplates().map((t) => ({
      key: t.key,
      enabled: t.enabled,
      config: t.config as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
  return out.count;
}

/**
 * For a new organisation (signup, "add an organisation"): its LeadSource rows. A platform write
 * stamped with the new organisation's id, part of creating it, so it is made whatever the
 * organisation's trial dates say (as the organisation row itself is).
 */
export async function provisionLeadSources(organisationId: string): Promise<number> {
  const out = await platformDb.leadSource.createMany({
    data: sourceTemplates().map((t) => ({
      organisationId,
      key: t.key,
      enabled: t.enabled,
      config: t.config as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
  return out.count;
}

/**
 * An item with no reference of its own gets one from its content, so running a source twice
 * over the same data finds the first lead (DUPLICATE) instead of making a second.
 */
export function itemWithRef(key: string, item: IntakeItem): IntakeItem {
  if (item.channelRef?.trim()) return item;
  const content = JSON.stringify({ ...item, raw: undefined });
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 32);
  return { ...item, channelRef: `${key}:${hash}` };
}

function result(
  key: string,
  runId: string | null,
  status: SourceRunResult["status"],
  extra: Partial<SourceRunResult> = {},
): SourceRunResult {
  return {
    key,
    runId,
    status,
    skipped: null,
    error: null,
    ...ZERO_COUNTS,
    searches: 0,
    fetches: 0,
    aiCalls: 0,
    ...extra,
  };
}

/**
 * Runs one source now for one organisation and records the run. A source that may not run
 * (unknown, not built, not in the plan, switched off, a webhook) writes a SKIPPED run with the
 * reason and returns. Otherwise its items go through ingestLead one by one; one bad item is
 * counted as rejected and does not stop the rest. Never throws.
 */
export async function runSource(
  organisationId: string,
  key: string,
  opts: { actor?: SessionUser | null; now?: Date; deps?: Partial<RunnerDeps> } = {},
): Promise<SourceRunResult> {
  const deps = { ...DEFAULT_DEPS, ...opts.deps };
  const now = opts.now ?? new Date();
  const actor = opts.actor ?? null;
  try {
    const db = tenantDb(organisationId);
    const def = deps.definition(key);
    if (!def)
      return result(key, null, "SKIPPED", { skipped: "UNKNOWN", error: skipMessage("UNKNOWN") });
    let row = await db.leadSource.findFirst({ where: { key } });
    if (!row) {
      await ensureLeadSources(db);
      row = await db.leadSource.findFirst({ where: { key } });
    }
    if (!row) throw new Error(`The ${key} source has no row for this organisation.`);
    const org = await platformDb.organisation.findUniqueOrThrow({
      where: { id: organisationId },
      select: { plan: true },
    });

    const reason = sourceSkipReason(def, row, org.plan);
    if (reason) {
      const error = skipMessage(reason, def);
      const run = await db.leadSourceRun.create({
        data: {
          sourceId: row.id,
          sourceKey: key,
          status: "SKIPPED",
          error,
          triggeredById: actor?.id ?? null,
          startedAt: now,
          finishedAt: now,
        },
      });
      await db.leadSource.update({ where: { id: row.id }, data: { lastStatus: reason } });
      return result(key, run.id, "SKIPPED", { skipped: reason, error });
    }

    const run = await db.leadSourceRun.create({
      data: { sourceId: row.id, sourceKey: key, triggeredById: actor?.id ?? null, startedAt: now },
    });
    const usage: UsageCounter = { searches: 0, fetches: 0, aiCalls: 0 };
    let counts = { ...ZERO_COUNTS };
    let error: string | null = null;
    try {
      counts = await work(def, row, org.plan, { organisationId, db, now, actor, usage, deps });
    } catch (err) {
      error = runError(err);
    }
    const status = runStatus(error);
    await db.leadSourceRun.update({
      where: { id: run.id },
      data: { ...counts, ...usage, status, error, finishedAt: new Date() },
    });
    await db.leadSource.update({
      where: { id: row.id },
      data: { lastRunAt: now, lastStatus: status },
    });
    return result(key, run.id, status, { ...counts, ...usage, error });
  } catch (err) {
    return result(key, null, "FAILED", { error: runError(err) });
  }
}

/** The run itself: settings, the source's items, then ingestLead for each. */
async function work(
  def: AnySourceDefinition,
  row: { config: Prisma.JsonValue; lastRunAt: Date | null },
  plan: Plan,
  run: {
    organisationId: string;
    db: TenantClient;
    now: Date;
    actor: SessionUser | null;
    usage: UsageCounter;
    deps: RunnerDeps;
  },
): Promise<RunCounts> {
  const { organisationId, usage, deps } = run;
  const parsed = def.configSchema.safeParse(row.config ?? {});
  if (!parsed.success) {
    throw new Error(
      `The source's settings are not valid: ${parsed.error.issues[0]?.message ?? ""}`,
    );
  }
  const loaded = await def.load?.();
  if (!loaded?.run) throw new Error("This source has nothing to run.");

  const allowance = leadAllowance(plan);
  const search = deps.search(organisationId);
  const ctx: SourceContext = {
    organisationId,
    db: run.db,
    config: parsed.data,
    now: run.now,
    lastRunAt: row.lastRunAt,
    mode: deps.mode(),
    fixtures: def.fixtures,
    allowance,
    usage,
    async search(query, opts = {}) {
      const out = await search(query, opts, {
        scope: organisationId,
        dailyLimit: allowance.searches,
      });
      if (!out.cached && !out.capped) usage.searches += 1;
      return out.results;
    },
    async fetch(url) {
      usage.fetches += 1;
      return deps.fetch(organisationId, url);
    },
  };
  const items = await loaded.run(ctx);

  const outcomes: (IntakeOutcome | "FAILED")[] = [];
  for (const raw of items) {
    try {
      const item = itemWithRef(def.key, { ...raw, sourceKey: raw.sourceKey ?? def.key });
      outcomes.push(
        await ingestLead(item, {
          actor: run.actor,
          organisationId,
          now: run.now,
          steps: deps.steps,
        }),
      );
    } catch {
      outcomes.push("FAILED");
    }
  }
  return tallyOutcomes(items.length, outcomes);
}
