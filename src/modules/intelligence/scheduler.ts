// intelligence module - the in-process scheduler (architecture: "Jobs: simple in-process
// scheduler for nightly recompute"). Started once from src/instrumentation.ts. No dependency:
// a timer wakes every few minutes and asks the pure `nightlyDue` whether to run.

import "server-only";

import { db } from "@/lib/db";
import { getOrganisationLocale, writableOrganisationIds } from "@/lib/organisation";
import { applyRetention } from "@/modules/privacy/mutations";
import { tenantDb } from "@/lib/tenant-db";

import { runTimedAutomations } from "@/modules/automation/engine";
import { prepareBriefings } from "@/modules/briefing/mutations";
import { returnDueNurtureLeads } from "@/modules/pipeline/mutations";
import { runWeeklySnapshot } from "@/modules/snapshots/mutations";
import { deliverDueWebhooks } from "@/modules/webhooks/deliver";

import { countUnscoredDeals, lastNightlyRun, runNightlyJob } from "./mutations";
import { jobsEnabled, nightlyDue } from "./service";

const TICK_MS = 10 * 60 * 1000;
const FIRST_TICK_MS = 60 * 1000;

/**
 * Postgres advisory lock key for the scheduled run. When the app runs on more than one
 * instance, every instance has its own timer; the lock makes sure only one of them does the
 * run and the others skip that tick. Any fixed 64-bit number works; this one spells "nightly".
 */
export const SCHEDULER_LOCK_KEY = BigInt(0x6e69676874);
/** A run longer than this gives the lock back (the transaction holding it is ended). */
const LOCK_HOLD_MS = 60 * 60 * 1000;

/**
 * Runs `work` while holding the scheduler's advisory lock, or returns "locked" straight away
 * when another instance (or connection) holds it. The lock is transaction-scoped, so Postgres
 * releases it when the run ends, fails or the instance dies; it can never be left behind.
 */
export async function withSchedulerLock<T>(work: () => Promise<T>): Promise<T | "locked"> {
  return db.$transaction(
    async (tx) => {
      const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${SCHEDULER_LOCK_KEY}) AS locked`;
      if (!row?.locked) return "locked" as const;
      return work();
    },
    { maxWait: 10_000, timeout: LOCK_HOLD_MS },
  );
}

const state = globalThis as unknown as { balloScheduler?: { running: boolean } };

/**
 * One tick, for every organisation with full access in turn (ADR-005; a suspended one, or one
 * that is read-only after its trial, is skipped, E12-11): run its nightly job when it is due, or
 * when it has open deals the engine has never scored (straight after a seed or an import).
 * Only one instance runs a tick at a time: the others get "locked" and skip it (see
 * `withSchedulerLock`). Never throws; a failed run is retried on the next tick and does not stop the other
 * organisations. "ran" when any ran, "failed" when any failed and none ran.
 */
export async function schedulerTick(
  now: Date = new Date(),
): Promise<"ran" | "idle" | "failed" | "locked"> {
  try {
    return await withSchedulerLock(() => tickUnlocked(now));
  } catch (err) {
    process.stderr.write(`[jobs] nightly recompute failed: ${String(err)}\n`);
    return "failed";
  }
}

async function tickUnlocked(now: Date): Promise<"ran" | "idle" | "failed"> {
  let ran = false;
  let failed = false;
  let organisationIds: string[] = [];
  try {
    organisationIds = await writableOrganisationIds(now);
  } catch (err) {
    process.stderr.write(`[jobs] nightly recompute failed: ${String(err)}\n`);
    return "failed";
  }
  for (const organisationId of organisationIds) {
    try {
      // Nurtured leads come back on their date (E14-08), whether or not the nightly job is due.
      await returnDueNurtureLeads(organisationId, now).catch((err: unknown) => {
        process.stderr.write(
          `[jobs] nurture return failed for ${organisationId}: ${String(err)}\n`,
        );
      });
      // Idle deals, overdue tasks and renewals (E14-05): every tick, each record once a stretch.
      await runTimedAutomations(organisationId);
      // Webhook retries (E18-05) that no timer is waiting for, e.g. after a restart. Never throws.
      await deliverDueWebhooks(organisationId);
      // The weekly forecast snapshot (E17-04): once a week, whatever the tick.
      await runWeeklySnapshot(organisationId, now).catch((err: unknown) => {
        process.stderr.write(
          `[jobs] forecast snapshot failed for ${organisationId}: ${String(err)}\n`,
        );
      });
      const db = tenantDb(organisationId);
      // E12-16: after 02:00 in the organisation's own time zone.
      const { timeZone } = await getOrganisationLocale(organisationId);
      const due =
        nightlyDue(now, await lastNightlyRun(db), timeZone) || (await countUnscoredDeals(db)) > 0;
      if (!due) continue;
      await runNightlyJob({ actor: null, organisationId, now });
      // E21-05: each member's briefing, worded overnight so it is ready in the morning.
      await prepareBriefings(organisationId, now).catch((err: unknown) => {
        process.stderr.write(`[jobs] briefings failed for ${organisationId}: ${String(err)}\n`);
      });
      // E13-46: lead data past its retention period goes with the nightly run.
      await applyRetention(organisationId, now);
      ran = true;
    } catch (err) {
      failed = true;
      process.stderr.write(
        `[jobs] nightly recompute failed for ${organisationId}: ${String(err)}\n`,
      );
    }
  }
  if (ran) return "ran";
  return failed ? "failed" : "idle";
}

/** Starts the timer once per process, on environments where jobs are enabled. */
export function startScheduler(): boolean {
  const { APP_ENV, JOBS_ENABLED } = process.env;
  if (!jobsEnabled({ APP_ENV, JOBS_ENABLED }) || state.balloScheduler) return false;
  const guard = { running: false };
  state.balloScheduler = guard;
  const tick = async () => {
    if (guard.running) return; // a long run must not overlap the next tick
    guard.running = true;
    try {
      await schedulerTick();
    } finally {
      guard.running = false;
    }
  };
  setTimeout(() => void tick(), FIRST_TICK_MS).unref?.();
  setInterval(() => void tick(), TICK_MS).unref?.();
  return true;
}
