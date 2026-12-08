// leadgen module - the lead source tick (E13-04). Same in-process scheduler as the nightly job
// (src/modules/intelligence/scheduler.ts): started from src/instrumentation.ts, only where jobs
// are enabled, one tick at a time per process and one instance at a time by an advisory lock.

import "server-only";

import { db } from "@/lib/db";
import { organisationPlan, writableOrganisationIds } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { jobsEnabled } from "@/modules/intelligence/service";

import { checkChannelTokens } from "./channels/store";
import { raiseOverdueInsights } from "./routing-store";
import { ensureLeadSources, runSource, type RunnerDeps, type SourceRunResult } from "./runner";
import { runCapped, sourcesToRun } from "./service";
import { sourceDefinition } from "./sources/registry";

const TICK_MS = 5 * 60 * 1000;
const FIRST_TICK_MS = 2 * 60 * 1000;

/** Postgres advisory lock key for the lead source tick ("leads"); the nightly job has its own. */
export const LEAD_SOURCE_LOCK_KEY = BigInt(0x6c65616473);
/** A tick longer than this gives the lock back. */
const LOCK_HOLD_MS = 30 * 60 * 1000;

/**
 * At most this many sources run at once in all, and this many per organisation, so one
 * organisation with many sources cannot starve the others (organisations take turns).
 */
export const LEAD_SOURCE_CAPS = { global: 4, perGroup: 2 } as const;

/** Runs `work` holding the lead source lock, or "locked" when another instance holds it. */
export async function withLeadSourceLock<T>(work: () => Promise<T>): Promise<T | "locked"> {
  return db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${LEAD_SOURCE_LOCK_KEY}) AS locked`;
      if (!row?.locked) return "locked" as const;
      return work();
    },
    { maxWait: 10_000, timeout: LOCK_HOLD_MS },
  );
}

export type LeadSourceTickResult = {
  runs: SourceRunResult[];
  /** Organisations whose rows could not be read; the others still ran. */
  failedOrganisations: string[];
};

/**
 * One tick: every organisation with full access (a suspended or read-only one is skipped), its
 * due poll and internal sources that are built, switched on and in its plan, run through its
 * own tenant client under the global and per-organisation caps. A switched-on source the plan
 * does not include is marked NEEDS_UPGRADE instead. One failing source or organisation does not
 * stop the others. Never throws.
 */
export async function leadSourceTick(
  now: Date = new Date(),
  opts: {
    caps?: { global: number; perGroup: number };
    deps?: Partial<RunnerDeps>;
    /** Limit the tick to these organisations (tests). */
    organisationIds?: readonly string[];
  } = {},
): Promise<LeadSourceTickResult | "locked"> {
  try {
    return await withLeadSourceLock(() => tickUnlocked(now, opts));
  } catch (err) {
    process.stderr.write(`[jobs] lead sources failed: ${String(err)}\n`);
    return { runs: [], failedOrganisations: [] };
  }
}

async function tickUnlocked(
  now: Date,
  opts: Parameters<typeof leadSourceTick>[1] & object,
): Promise<LeadSourceTickResult> {
  const lookup = opts.deps?.definition ?? sourceDefinition;
  let organisationIds = await writableOrganisationIds(now);
  if (opts.organisationIds) {
    const only = new Set(opts.organisationIds);
    organisationIds = organisationIds.filter((id) => only.has(id));
  }
  const failedOrganisations: string[] = [];
  const tasks: { group: string; run: () => Promise<SourceRunResult> }[] = [];
  for (const organisationId of organisationIds) {
    try {
      const tdb = tenantDb(organisationId);
      const plan = await organisationPlan(organisationId);
      if (!plan) continue;
      await ensureLeadSources(tdb);
      // New leads past their first-response time: one insight each for the manager (E13-18).
      await raiseOverdueInsights(organisationId, tdb, now);
      const rows = await tdb.leadSource.findMany({
        select: {
          key: true,
          enabled: true,
          intervalMinutes: true,
          lastRunAt: true,
          lastStatus: true,
        },
        orderBy: { key: "asc" },
      });
      const { run, needsUpgrade } = sourcesToRun(rows, plan, now, lookup);
      const mark = rows
        .filter((r) => needsUpgrade.includes(r.key) && r.lastStatus !== "NEEDS_UPGRADE")
        .map((r) => r.key);
      if (mark.length) {
        await tdb.leadSource.updateMany({
          where: { key: { in: mark } },
          data: { lastStatus: "NEEDS_UPGRADE" },
        });
      }
      for (const key of run) {
        tasks.push({
          group: organisationId,
          run: () => runSource(organisationId, key, { now, deps: opts.deps }),
        });
      }
    } catch (err) {
      failedOrganisations.push(organisationId);
      process.stderr.write(`[jobs] lead sources failed for ${organisationId}: ${String(err)}\n`);
    }
  }
  const settled = await runCapped(tasks, opts.caps ?? LEAD_SOURCE_CAPS);
  const runs = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
  // Connected channels (E13-05): renew tokens about to expire, or tell the admins once. A tick
  // limited to some organisations (tests) leaves the platform-wide check out.
  if (!opts.organisationIds) await checkChannelTokens({ now });
  return { runs, failedOrganisations };
}

const state = globalThis as unknown as { balloLeadSources?: { running: boolean } };

/** Starts the lead source timer once per process, on environments where jobs are enabled. */
export function startLeadSourceScheduler(): boolean {
  const { APP_ENV, JOBS_ENABLED } = process.env;
  if (!jobsEnabled({ APP_ENV, JOBS_ENABLED }) || state.balloLeadSources) return false;
  const guard = { running: false };
  state.balloLeadSources = guard;
  const tick = async () => {
    if (guard.running) return; // a long tick must not overlap the next
    guard.running = true;
    try {
      await leadSourceTick();
    } finally {
      guard.running = false;
    }
  };
  setTimeout(() => void tick(), FIRST_TICK_MS).unref?.();
  setInterval(() => void tick(), TICK_MS).unref?.();
  return true;
}
