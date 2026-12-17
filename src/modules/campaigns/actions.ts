"use server";

// campaigns module - server actions. The session user -> the checked, validated write or read.
// Every action returns a result instead of throwing.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { errorResponse, parseInput, type ErrorBody } from "@/lib/validation";

import {
  approveCampaign,
  cancelCampaign,
  createFollowUpTasks,
  disqualifySilentLeads,
  followUpCampaign,
  followUpSequence,
  launchCampaign,
  pickWinner,
  resumeCampaign,
  sendCampaignTest,
} from "./mutations";
import {
  campaignAudience,
  campaignSuggestions,
  dealComms,
  draftCampaignMessage,
  draftForAudience,
  draftOwnMessages,
  campaignPeople,
  listCampaigns,
  previewFor,
  type CampaignMember,
} from "./queries";
import {
  CAMPAIGN_KEYS,
  checkMessage,
  playOf,
  type CampaignSuggestion,
  type CheckNote,
} from "./service";
import { smsSize } from "@/modules/templates/service";
import {
  audienceDraftSchema,
  draftSchema,
  previewSchema,
  CAMPAIGN_CHANNELS,
  type CampaignPerson,
  type CampaignRow,
  type AudienceDraft,
  type OwnDraft,
  type DraftResult,
  type LaunchOutcome,
} from "./types";
import { z } from "zod";

import { createNextStepTask, replyAssist, type ReplyAssist } from "./replies";
import { saveCommsRules, type CommsRules } from "./settings";
import { enrolInSequence, listSequences, saveSequence, type SequenceRow } from "./sequences";
import { draftJourneyFromWords } from "@/modules/journeys/mutations";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function sessionUser() {
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  return user;
}

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

function revalidateComms() {
  revalidatePath("/campaigns");
  revalidatePath("/messages");
  revalidatePath("/communications");
  revalidatePath("/leads");
  revalidatePath("/accounts");
  revalidatePath("/engagement");
}

export async function campaignSuggestionsAction(): Promise<ActionResult<CampaignSuggestion[]>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return campaignSuggestions(user);
  });
}

const audienceSchema = z.object({
  playKey: z.enum(CAMPAIGN_KEYS),
  channel: z.enum(CAMPAIGN_CHANNELS),
});

export async function campaignAudienceAction(
  input: unknown,
): Promise<ActionResult<CampaignMember[]>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    const { playKey, channel } = parseInput(audienceSchema, input);
    return campaignAudience(user, playKey, channel);
  });
}

export async function draftMessageAction(input: unknown): Promise<ActionResult<DraftResult>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return draftCampaignMessage(user, parseInput(draftSchema, input));
  });
}

/** The compose step's draft: the shared message and any own messages. */
export async function draftAudienceAction(input: unknown): Promise<ActionResult<AudienceDraft>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return draftForAudience(user, parseInput(audienceDraftSchema, input));
  });
}

/** The own messages alone, asked for once the shared message is on screen. */
export async function draftOwnAction(input: unknown): Promise<ActionResult<OwnDraft[]>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return draftOwnMessages(user, parseInput(audienceDraftSchema, input));
  });
}

export async function previewMessageAction(
  input: unknown,
): Promise<ActionResult<{ name: string; subject: string; body: string }>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return previewFor(user, parseInput(previewSchema, input));
  });
}

const checkSchema = z.object({
  channel: z.enum(CAMPAIGN_CHANNELS),
  subject: z.string().max(10_000).catch(""),
  body: z.string().max(10_000).catch(""),
});

/** Notes on a message as it is written; no database. */
export async function checkMessageAction(input: unknown): Promise<ActionResult<CheckNote[]>> {
  return run(async () => {
    await sessionUser();
    const m = parseInput(checkSchema, input);
    return checkMessage(m, m.channel, smsSize);
  });
}

export async function launchCampaignAction(input: unknown): Promise<ActionResult<LaunchOutcome>> {
  return run(async () => {
    const out = await launchCampaign(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

export async function approveCampaignAction(input: unknown) {
  return run(async () => {
    const out = await approveCampaign(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

export async function cancelCampaignAction(input: unknown) {
  return run(async () => {
    const out = await cancelCampaign(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

export async function pickWinnerAction(input: unknown) {
  return run(async () => {
    const out = await pickWinner(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

export async function listCampaignsAction(): Promise<ActionResult<CampaignRow[]>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return listCampaigns(user);
  });
}

/** Everyone a campaign picked and where they stand (its People tab). */
export async function campaignPeopleAction(
  campaignId: string,
): Promise<ActionResult<CampaignPerson[]>> {
  return run(async () => {
    const user = await sessionUser();
    assertCan(user, "engagement.log");
    return campaignPeople(user, String(campaignId).slice(0, 64));
  });
}

/** Undo for Stop: puts a campaign stopped a moment ago back as it was. */
export async function resumeCampaignAction(input: unknown) {
  return run(async () => {
    const out = await resumeCampaign(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

/** Send me a test, before it goes. */
export async function sendTestAction(input: unknown) {
  return run(async () => {
    const out = await sendCampaignTest(await sessionUser(), input);
    revalidatePath("/campaigns");
    return out;
  });
}

/** A follow-up campaign to the people who did not reply. */
export async function followUpCampaignAction(input: unknown): Promise<ActionResult<LaunchOutcome>> {
  return run(async () => {
    const out = await followUpCampaign(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

/** The people who did not reply go on a follow-up sequence. */
export async function followUpSequenceAction(input: unknown) {
  return run(async () => {
    const out = await followUpSequence(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

/** A play's own message on a channel, to start the message step from. */
export async function playMessageAction(
  input: unknown,
): Promise<ActionResult<{ subject: string; body: string }>> {
  return run(async () => {
    await sessionUser();
    const { playKey, channel } = parseInput(audienceSchema, input);
    return playOf(playKey).messages[channel];
  });
}

// ---- Replies ----

export async function replyAssistAction(
  contactId: string,
): Promise<ActionResult<ReplyAssist | null>> {
  return run(async () => replyAssist(await sessionUser(), String(contactId)));
}

export async function nextStepTaskAction(input: unknown) {
  return run(async () => {
    const out = await createNextStepTask(await sessionUser(), input);
    revalidatePath("/messages");
    return out;
  });
}

// ---- Sequences ----

export async function listSequencesAction(): Promise<ActionResult<SequenceRow[]>> {
  return run(async () => listSequences(await sessionUser()));
}

export async function saveSequenceAction(input: unknown) {
  return run(async () => {
    const out = await saveSequence(await sessionUser(), input);
    revalidatePath("/campaigns");
    return out;
  });
}

/** E21-14: a journey drafted from a sentence, for the builder to show. Nothing is saved. */
export async function draftJourneyAction(input: unknown) {
  return run(async () => draftJourneyFromWords(await sessionUser(), input));
}

export async function enrolAction(input: unknown) {
  return run(async () => {
    const out = await enrolInSequence(await sessionUser(), input);
    revalidateComms();
    return out;
  });
}

export async function dealCommsAction(opportunityId: string) {
  return run(async () => dealComms(await sessionUser(), String(opportunityId)));
}

export async function saveCommsRulesAction(
  input: Record<string, string>,
): Promise<ActionResult<CommsRules>> {
  return run(async () => {
    const r = await saveCommsRules(await sessionUser(), input);
    revalidatePath("/settings");
    return r;
  });
}

export async function disqualifySilentAction(
  campaignId: string,
): Promise<ActionResult<{ disqualified: number }>> {
  return run(async () => {
    const r = await disqualifySilentLeads(await sessionUser(), campaignId);
    revalidateComms();
    revalidatePath("/campaigns");
    return r;
  });
}

export async function followUpTasksAction(
  campaignId: string,
  days: number,
): Promise<ActionResult<{ created: number; due: string }>> {
  return run(async () => {
    const r = await createFollowUpTasks(await sessionUser(), campaignId, days);
    revalidatePath("/tasks");
    revalidatePath("/campaigns");
    return r;
  });
}
