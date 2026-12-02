// intelligence module - the in-process scheduler (architecture: "Jobs: simple in-process
// scheduler for nightly recompute"). Started once from src/instrumentation.ts. No dependency:
// a timer wakes every few minutes and asks the pure `nightlyDue` whether to run.

import "server-only";

import { countUnscoredDeals, lastNightlyRun, runNightlyJob } from "./mutations";
import { jobsEnabled, nightlyDue } from "./service";

const TICK_MS = 10 * 60 * 1000;
const FIRST_TICK_MS = 60 * 1000;

const state = globalThis as unknown as { balloScheduler?: { running: boolean } };

/**
 * One tick: run the nightly job when it is due, or when there are open deals the engine has
 * never scored (straight after a seed). Never throws; a failed run is retried on the next tick.
 */
export async function schedulerTick(now: Date = new Date()): Promise<"ran" | "idle" | "failed"> {
  try {
    const due = nightlyDue(now, await lastNightlyRun()) || (await countUnscoredDeals()) > 0;
    if (!due) return "idle";
    await runNightlyJob({ actor: null, now });
    return "ran";
  } catch (err) {
    process.stderr.write(`[jobs] nightly recompute failed: ${String(err)}\n`);
    return "failed";
  }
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
