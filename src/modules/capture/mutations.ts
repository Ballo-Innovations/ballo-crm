// capture module - writes (E21-09): transcribe a voice note, draft what to record from a call or
// meeting, and save what the person confirmed: the engagement (with its full text), the tasks
// and the stage change. Nothing is written before the person confirms.

import "server-only";

import { z } from "zod";

import type { SessionUser } from "@/lib/auth";
import { withAudit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { formatFor } from "@/lib/format";
import { generateNarrativeResult, MAX_AUDIO_BYTES, transcribeAudio } from "@/lib/llm";
import type { ExtractionDeps } from "@/lib/extraction-client";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { getOrganisationLocale } from "@/lib/organisation";
import { accountReadFilter, assertCan, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { changeOpportunityStage } from "@/modules/pipeline/mutations";
import { getStageConfig } from "@/modules/pipeline/queries";
import { isOpenStage } from "@/modules/pipeline/service";
import { createTask } from "@/modules/tasks/mutations";

import {
  acceptCaptureReply,
  CAPTURE_TYPES,
  capturePrompt,
  MAX_CAPTURE_TASKS,
  MAX_SUMMARY,
  MAX_TRANSCRIPT,
  ruleCapture,
  type CaptureContext,
  type CaptureDraft,
} from "./service";

const DAY = 24 * 60 * 60 * 1000;

const subjectSchema = z.object({
  type: z.enum(["account", "opportunity"], { error: "That record isn't available." }),
  id: z.string().min(1).max(40),
});
type Subject = z.output<typeof subjectSchema>;

/** The record as this user may see it: its account, name and, for a deal, its stages. */
async function subjectOf(user: SessionUser, s: Subject) {
  const db = tenantDb(user.organisationId);
  if (s.type === "account") {
    const a = await db.account.findFirst({
      where: { AND: [accountReadFilter(user), { id: s.id }] },
      select: { id: true, name: true },
    });
    if (!a) throw new AppError("NOT_FOUND", "That record isn't available.");
    const ctx: CaptureContext = { stages: [], currentStage: null };
    return { accountId: a.id, opportunityId: null, name: a.name, ctx };
  }
  const d = await db.opportunity.findFirst({
    where: { AND: [opportunityReadFilter(user), { id: s.id }] },
    select: { id: true, accountId: true, stage: true, account: { select: { name: true } } },
  });
  if (!d) throw new AppError("NOT_FOUND", "That record isn't available.");
  const config = await getStageConfig(db);
  const ctx: CaptureContext = {
    stages: config
      .filter((st) => isOpenStage(st.stage))
      .map((st) => ({ key: st.stage, name: st.name })),
    currentStage: d.stage,
  };
  return { accountId: d.accountId, opportunityId: d.id, name: d.account.name, ctx };
}

const textSchema = subjectSchema.extend({
  text: z
    .string({ error: "Paste or record what was said." })
    .trim()
    .min(20, "Say a little more about the call or meeting.")
    .max(MAX_TRANSCRIPT, "That is too long: keep it under 20,000 characters."),
});

/**
 * A draft of what to record from a call or meeting, for the person to confirm. Brutus drafts it
 * and the reply is checked (`acceptCaptureReply`); when Brutus is off, down or strays, the words
 * alone give the draft (`ruleCapture`). Never throws for a Brutus failure.
 */
export async function draftCapture(
  user: SessionUser,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<{ draft: CaptureDraft; source: "ai" | "rules"; stages: CaptureContext["stages"] }> {
  assertCan(user, "engagement.log");
  const input = parseInput(textSchema, raw);
  const subject = await subjectOf(user, input);
  const fallback = ruleCapture(input.text);
  const prompt = capturePrompt(input.text, subject.ctx, subject.name);
  let accepted: CaptureDraft | null = null;
  const out = await generateNarrativeResult(
    user.organisationId,
    {
      kind: "CAPTURE",
      refId: `${input.type}:${input.id}`,
      prompt,
      task: { kind: "draft", instructions: prompt },
      fallback: JSON.stringify(fallback),
      accept: (reply) => {
        accepted = acceptCaptureReply(reply, subject.ctx);
        return accepted
          ? { ok: true, text: JSON.stringify(accepted) }
          : { ok: false, reason: "not a draft" };
      },
    },
    deps,
  );
  if (out.template) return { draft: fallback, source: "rules", stages: subject.ctx.stages };
  // A cached reply was checked when it was stored; check it again all the same.
  const draft = accepted ?? acceptCaptureReply(out.text, subject.ctx) ?? fallback;
  return { draft, source: "ai", stages: subject.ctx.stages };
}

const audioSchema = z.object({
  audio: z
    .string({ error: "Record or choose a voice note." })
    // A recording saved as .webm is labelled video/webm even when it is sound only.
    .regex(/^data:(audio\/[\w.+-]+|video\/webm)(;[\w=.-]+)*;base64,/, "That isn't a voice note.")
    .max(Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 200, "Keep the voice note under 8 MB."),
});

/** The words in a voice note, or null when Brutus cannot transcribe it now. */
export async function transcribeVoiceNote(
  user: SessionUser,
  raw: unknown,
  deps: Partial<ExtractionDeps> = {},
): Promise<string | null> {
  assertCan(user, "engagement.log");
  const { audio } = parseInput(audioSchema, raw);
  const text = await transcribeAudio(user.organisationId, audio, deps);
  return text ? text.slice(0, MAX_TRANSCRIPT) : null;
}

const saveSchema = subjectSchema.extend({
  kind: z.enum(CAPTURE_TYPES, { error: "Pick what it was." }),
  title: z.string().trim().min(1, "Give it a title.").max(120, "Keep it under 120 characters."),
  summary: z
    .string()
    .trim()
    .min(1, "Write the summary.")
    .max(MAX_SUMMARY * 3, "Keep the summary under 1,800 characters."),
  transcript: z.string().trim().max(MAX_TRANSCRIPT).default(""),
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(1, "Say what the task is.").max(140),
        dueInDays: z.coerce.number().int().min(0).max(60),
      }),
    )
    .max(MAX_CAPTURE_TASKS)
    .default([]),
  stage: z.string().max(40).nullable().default(null),
});

/**
 * Saves the draft the person confirmed: the engagement on the account (and deal), with the full
 * text kept on it; each task, due in its days; and the stage change, when it is still an open
 * stage the deal is not in. Audited, each part by its own module.
 */
export async function saveCapture(user: SessionUser, raw: unknown, now: Date = new Date()) {
  assertCan(user, "engagement.log");
  const input = parseInput(saveSchema, raw);
  const subject = await subjectOf(user, input);
  if (input.stage && !subject.ctx.stages.some((s) => s.key === input.stage)) {
    throw new AppError("VALIDATION", "Pick an open stage from the list.", {
      stage: "Pick an open stage from the list.",
    });
  }
  const db = tenantDb(user.organisationId);
  const event = await withAudit(
    {
      actor: user,
      entity: "EngagementEvent",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: (e: { id: string }) => ({ id: e.id, type: input.kind, title: input.title }),
    },
    () =>
      db.$transaction(async (tx) => {
        const created = await tx.engagementEvent.create({
          data: {
            accountId: subject.accountId,
            opportunityId: subject.opportunityId,
            type: input.kind,
            title: input.title,
            body: input.summary,
            occurredAt: now,
            createdById: user.id,
            meta: { captured: true, ...(input.transcript ? { transcript: input.transcript } : {}) },
          },
          select: { id: true },
        });
        await recomputeAccountEngagementScore(tx, subject.accountId, { now });
        return created;
      }),
  );
  const fmt = formatFor(await getOrganisationLocale(user.organisationId));
  for (const t of input.tasks) {
    await createTask(
      user,
      { type: input.type, id: input.id },
      { title: t.title, dueDate: fmt.isoDate(new Date(now.getTime() + t.dueInDays * DAY)) },
    );
  }
  if (input.stage && subject.opportunityId && input.stage !== subject.ctx.currentStage) {
    await changeOpportunityStage(user, subject.opportunityId, { stage: input.stage });
  }
  return { eventId: event.id, tasks: input.tasks.length, stage: input.stage };
}
