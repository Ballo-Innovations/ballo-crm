// campaigns module - the comms tick. Same in-process scheduler as the lead sources
// (src/modules/leadgen/scheduler.ts): started from src/instrumentation.ts where jobs are enabled,
// one tick at a time per process and one instance at a time by an advisory lock. Each tick sends
// what is due: scheduled campaigns and queued sends, then the due sequence steps.

import "server-only";

import { db } from "@/lib/db";
import { writableOrganisationIds } from "@/lib/organisation";
import { jobsEnabled } from "@/modules/intelligence/service";
import { sendDueAlertBatches, sendDueDigest } from "@/modules/leadalerts/mutations";
import { syncDueMailboxes } from "@/modules/mailsync/mutations";

import { refreshSendTimeStats, runDueCampaigns } from "./mutations";
import { runDueSequenceSteps } from "./sequences";

const TICK_MS = 5 * 60 * 1000;
const FIRST_TICK_MS = 90 * 1000;
/** Postgres advisory lock key for the comms tick ("comms"). */
export const COMMS_LOCK_KEY = BigInt(0x636f6d6d73);

export type CommsTickResult = { campaignSends: number; sequenceSteps: number; failed: string[] };

/** One tick over every organisation with full access. Never throws. */
export async function commsTick(now: Date = new Date()): Promise<CommsTickResult | "locked"> {
  try {
    return await db.$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${COMMS_LOCK_KEY}) AS locked`;
        if (!row?.locked) return "locked" as const;
        const out: CommsTickResult = { campaignSends: 0, sequenceSteps: 0, failed: [] };
        for (const organisationId of await writableOrganisationIds(now)) {
          try {
            out.campaignSends += await runDueCampaigns(organisationId, now);
            out.sequenceSteps += await runDueSequenceSteps(organisationId, now);
            // E13-48: the quarter-hour's lead alerts, and the managers' 08:00 digest.
            await sendDueAlertBatches(organisationId, now);
            await sendDueDigest(organisationId, now);
            // E17-05: connected mailboxes not read for a quarter of an hour.
            await syncDueMailboxes(organisationId, now);
            // Once a night, in the first tick after 02:00 UTC: the best-time table.
            if (now.getUTCHours() === 2 && now.getUTCMinutes() < TICK_MS / 60_000)
              await refreshSendTimeStats(organisationId, now);
          } catch (err) {
            out.failed.push(organisationId);
            process.stderr.write(`[jobs] comms failed for ${organisationId}: ${String(err)}\n`);
          }
        }
        return out;
      },
      { maxWait: 10_000, timeout: 20 * 60 * 1000 },
    );
  } catch (err) {
    process.stderr.write(`[jobs] comms tick failed: ${String(err)}\n`);
    return { campaignSends: 0, sequenceSteps: 0, failed: [] };
  }
}

const state = globalThis as unknown as { balloComms?: { running: boolean } };

export function startCommsScheduler(): boolean {
  const { APP_ENV, JOBS_ENABLED } = process.env;
  if (!jobsEnabled({ APP_ENV, JOBS_ENABLED }) || state.balloComms) return false;
  const guard = { running: false };
  state.balloComms = guard;
  const tick = async () => {
    if (guard.running) return;
    guard.running = true;
    try {
      await commsTick();
    } finally {
      guard.running = false;
    }
  };
  setTimeout(() => void tick(), FIRST_TICK_MS).unref?.();
  setInterval(() => void tick(), TICK_MS).unref?.();
  return true;
}
