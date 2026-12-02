"use server";

// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { createContract, generateContractPdf, sendContract, signContract } from "./mutations";
import { prefillFor } from "./queries";
import type { MergeValues } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/contracts");
    return { ok: true, data };
  } catch (err) {
    return fail(err);
  }
}

/** The error body for the client; unexpected errors are logged on the server first. */
function fail(err: unknown): { ok: false } & ErrorBody {
  if (!(err instanceof AppError)) console.error("[contracts]", err);
  return { ok: false, ...errorResponse(err).body };
}

export async function prefillAction(accountId: string, opportunityId: string | null) {
  return run(async (user): Promise<MergeValues> => {
    const p = await prefillFor(
      user,
      String(accountId),
      opportunityId ? String(opportunityId) : null,
    );
    if (!p) throw new AppError("NOT_FOUND", "That account isn't available.");
    return p.values;
  });
}

export async function createContractAction(input: {
  templateId: string;
  accountId: string;
  opportunityId?: string;
  title?: string;
  values: MergeValues;
}) {
  return run(async (user) => (await createContract(user, input)).id);
}

export async function generatePdfAction(id: string) {
  return run(async (user) => (await generateContractPdf(user, id)).id);
}

export async function sendContractAction(
  id: string,
  input: { signers: { name: string; email: string }[] },
) {
  return run(async (user) => (await sendContract(user, id, input)).id);
}

/** Public: the signing page has no session; the single-use token is the authority. */
export async function signContractAction(input: {
  token: string;
  signature: string;
  consent: boolean;
}) {
  try {
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
    // No revalidatePath here: it would re-render this page as "already signed" and hide the
    // thank-you. The contracts pages are dynamic, so they show the new status anyway.
    const data = await signContract(input, { ip });
    return { ok: true as const, data: { status: data.status } };
  } catch (err) {
    return fail(err);
  }
}
