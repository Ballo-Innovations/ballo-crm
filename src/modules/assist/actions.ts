"use server";

// assist module - smart forms (E5-10 to E5-14). The session user -> checked input -> hints or
// fill values. Read only: nothing here saves a record, so there is no audit row; the form's own
// save action does that when the user taps Save.

import { z } from "zod";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { readCard } from "./card";
import { calendarDrafts, engagementDrafts, type EngagementDraft } from "./drafts";
import { fillForm } from "./fill";
import { planGoal } from "./goal";
import { researchCompany, type ResearchResult } from "./research";
import { reportFromWordsWithBrutus } from "./report";
import type { WordsResult } from "./report-words";
import { checkDefinition } from "@/modules/reports/service";
import { definitionSchema, type ReportDefinition } from "@/modules/reports/types";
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

/** Research by name on the new-account form: values from the company's own site. */
export async function researchCompanyAction(
  name: string,
  pickUrl?: string,
): Promise<AssistResult<ResearchResult>> {
  return run((user) => researchCompany(user, { name }, pickUrl));
}

/** A business card photo on the new-lead form: the lead form's values. */
export async function readCardAction(image: string): Promise<AssistResult<FillResult>> {
  return run((user) => readCard(user, image));
}

/** Engagements found in recent inbound messages, for the Log engagement form. */
export async function engagementDraftsAction(): Promise<AssistResult<EngagementDraft[]>> {
  return run((user) => engagementDrafts(user));
}

/** "Start from the goal" on New message: the campaign or filters to set up. */
export async function planGoalAction(goal: string) {
  return run((user) => planGoal(user, goal));
}

const wordsSchema = z.string().trim().min(1, "Say what you want to see.").max(500);

/** The report builder in words: a new definition, or the one on screen refined. */
export async function reportFromWordsAction(
  text: string,
  base: ReportDefinition | null,
): Promise<AssistResult<WordsResult & { source: "brutus" | "rules" }>> {
  return run(async (user) => {
    const res = await reportFromWordsWithBrutus(
      user,
      wordsSchema.parse(text),
      base ? definitionSchema.parse(base) : null,
    );
    const problems = checkDefinition(res.definition);
    if (problems.length) throw new AppError("VALIDATION", problems[0]!);
    return res;
  });
}

/** Engagements found in the person's calendar (.ics link or file), for the Log engagement form. */
export async function calendarDraftsAction(input: {
  url?: string;
  ics?: string;
}): Promise<AssistResult<EngagementDraft[]>> {
  return run((user) => calendarDrafts(user, input));
}
