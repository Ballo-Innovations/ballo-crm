"use server";

// assist module - smart forms (E5-10 to E5-14). The session user -> checked input -> hints or
// fill values. Read only: nothing here saves a record, so there is no audit row; the form's own
// save action does that when the user taps Save.

import { z } from "zod";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { fillForm } from "./fill";
import { getDealHints, getLeadHints } from "./queries";
import {
  fillInputSchema,
  leadHintsInputSchema,
  type DealHints,
  type FillInput,
  type FillResult,
  type LeadHints,
} from "./types";

export type AssistResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<AssistResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

const accountIdSchema = z.string().trim().max(64).nullable();

export async function dealHintsAction(accountId: string | null): Promise<AssistResult<DealHints>> {
  return run((user) => getDealHints(user, accountIdSchema.parse(accountId) || null));
}

export async function leadHintsAction(input: {
  company: string;
  email: string;
}): Promise<AssistResult<LeadHints>> {
  return run((user) => getLeadHints(user, leadHintsInputSchema.parse(input)));
}

export async function fillFormAction(input: FillInput): Promise<AssistResult<FillResult>> {
  return run((user) => fillForm(user, fillInputSchema.parse(input)));
}
