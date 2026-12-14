"use server";

// sitevisits module - server actions (E17-06).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveSiteTracking } from "./mutations";
import { accountVisits, trackingOn, visitsFor } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(fn: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await fn(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function saveSiteTrackingAction(raw: unknown) {
  return run(async (user) => {
    const out = await saveSiteTracking(user, raw);
    revalidatePath("/settings");
    return out;
  });
}

/** A lead's website visits, and whether tracking is on (the panel hides when off and empty). */
export async function leadVisitsAction(leadId: string) {
  return run(async (user) => {
    const [visits, tracking] = await Promise.all([
      visitsFor(user, { leadId: String(leadId) }),
      trackingOn(user.organisationId),
    ]);
    return {
      tracking,
      people: visits?.sessions.length ? [{ id: String(leadId), name: null, visits }] : [],
    };
  });
}

/** The website visits of an account's contacts. */
export async function accountVisitsAction(accountId: string) {
  return run(async (user) => {
    const [rows, tracking] = await Promise.all([
      accountVisits(user, String(accountId)),
      trackingOn(user.organisationId),
    ]);
    return {
      tracking,
      people: rows.map((r) => ({
        id: r.contactId,
        name: r.name as string | null,
        visits: r.visits,
      })),
    };
  });
}
