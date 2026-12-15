// calls module (E14-11) - writes: place a call, follow it until it ends, wrap it up with a note
// and a next task, and the rep's saved voicemail message. Every call goes through the telephony
// adapter (the mock, or the live provider when one is configured), which writes its own
// IntegrationLog row. A contact's call is a CALL event on the account; a lead's is a message on
// the lead's thread, on the phone channel.

import "server-only";

import { LeadChannel, LeadStatus, MessageDirection, TaskKind, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { getAdapter, type RegistryDeps } from "@/modules/integrations/registry";
import { CALL_FROM_LINE, type CallOutcome, type CallState } from "@/modules/integrations/types";
import { leadReadFilter } from "@/modules/pipeline/queries";
import { findSuppression } from "@/modules/privacy/store";
import { createTask } from "@/modules/tasks/mutations";

import { callMeta, callSummary, canLeaveVoicemail, startOf, withNote } from "./service";
import {
  callRefSchema,
  placeCallSchema,
  voicemailSchema,
  wrapUpSchema,
  type CallRef,
  type CallTarget,
  type CallView,
} from "./types";

/** Replaceable parts, for tests. */
export type CallDeps = Partial<RegistryDeps> & {
  /** The line calls go out from; the environment's, else the default line. */
  from?: string;
  /** Whether the provider can leave a saved message; the environment's when left out. */
  voicemailSupported?: boolean;
  clock?: () => Date;
};

/** The mock can leave a message; a live provider only where the server says it can. */
export function voicemailSupported(deps: CallDeps = {}): boolean {
  if (deps.voicemailSupported !== undefined) return deps.voicemailSupported;
  const live = process.env.INTEGRATION_MODE === "live" && !!process.env.TELEPHONY_API_URL;
  return live ? process.env.TELEPHONY_VOICEMAIL === "true" : true;
}

const fromLine = (deps: CallDeps) =>
  deps.from ?? process.env.TELEPHONY_FROM_NUMBER ?? CALL_FROM_LINE;

const registry = (deps: CallDeps, organisationId: string) => ({
  config: deps.config,
  http: deps.http,
  log: deps.log,
  now: deps.now,
  organisationId,
});

type Person = {
  target: CallTarget;
  name: string;
  phone: string;
  email: string | null;
  accountId: string | null;
  lead: { status: LeadStatus; firstTouchAt: Date | null } | null;
};

/** The person behind a target, for someone who may open their record. */
async function findPerson(
  db: TenantClient,
  user: SessionUser,
  target: CallTarget,
): Promise<Person> {
  if (target.type === "contact") {
    const c = await db.contact.findFirst({
      where: { id: target.id, account: accountReadFilter(user) },
      select: { firstName: true, lastName: true, phone: true, email: true, accountId: true },
    });
    if (!c) throw new AppError("NOT_FOUND", "That contact is not available.");
    if (!c.phone) throw new AppError("VALIDATION", "Add a phone number to this contact first.");
    return {
      target,
      name: `${c.firstName} ${c.lastName}`.trim(),
      phone: c.phone,
      email: c.email,
      accountId: c.accountId,
      lead: null,
    };
  }
  const l = await db.lead.findFirst({
    where: { AND: [{ id: target.id }, await leadReadFilter(user)] },
    select: {
      company: true,
      contactName: true,
      phone: true,
      email: true,
      status: true,
      firstTouchAt: true,
    },
  });
  if (!l) throw new AppError("NOT_FOUND", "That lead is not available.");
  if (!l.phone) throw new AppError("VALIDATION", "Add a phone number to this lead first.");
  return {
    target,
    name: l.contactName || l.company,
    phone: l.phone,
    email: l.email,
    accountId: null,
    lead: { status: l.status, firstTouchAt: l.firstTouchAt },
  };
}

function viewOf(ref: CallRef, state: CallState, startedAt: Date): CallView {
  const ended = state.ended !== false;
  return {
    ref,
    callId: state.callId,
    ended,
    outcome: ended ? (state.outcome ?? "ANSWERED") : null,
    durationSeconds: state.durationSeconds ?? null,
    startedAt: startedAt.toISOString(),
    voicemailLeft: state.voicemailLeft === true,
  };
}

/** Whether the call got through to the person or their voicemail. */
function reached(state: CallState): boolean {
  return state.ended !== false && state.outcome !== "NO_ANSWER" && state.outcome !== "BUSY";
}

/** A lead that was reached by phone is contacted, as one that was messaged is. Audited. */
async function markLeadReached(
  user: SessionUser,
  db: TenantClient,
  leadId: string,
  lead: { status: LeadStatus; firstTouchAt: Date | null },
  now: Date,
) {
  const toContacted = lead.status === LeadStatus.NEW;
  if (!toContacted && lead.firstTouchAt) return;
  const data = {
    ...(toContacted ? { status: LeadStatus.CONTACTED } : {}),
    ...(lead.firstTouchAt ? {} : { firstTouchAt: now }),
  };
  await withAudit(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before: { status: lead.status, firstTouchAt: lead.firstTouchAt },
      after: data,
    },
    () => db.lead.update({ where: { id: leadId }, data, select: { id: true } }),
  );
}

/**
 * Calls a contact or a lead and logs the call with when it started, how long it lasted and how
 * it ended, without the rep typing any of it. Refused for someone on the do-not-contact list.
 * A provider failure is a clear message, never a crash; its detail is in the integration log.
 */
export async function placeCall(
  user: SessionUser,
  raw: unknown,
  deps: CallDeps = {},
): Promise<CallView> {
  assertCan(user, "engagement.log");
  const { voicemail, ...target } = parseInput(placeCallSchema, raw);
  const db = tenantDb(user.organisationId);
  const person = await findPerson(db, user, target);
  if (await findSuppression(db, { phone: person.phone, email: person.email })) {
    throw new AppError(
      "VALIDATION",
      `${person.name} is on the do-not-contact list and can't be called.`,
    );
  }
  let message: string | undefined;
  if (voicemail) {
    const member = await db.membership.findFirst({
      where: { userId: user.id },
      select: { voicemailMessage: true },
    });
    if (!canLeaveVoicemail(voicemailSupported(deps), member?.voicemailMessage)) {
      throw new AppError("VALIDATION", "Save a voicemail message first.");
    }
    message = member?.voicemailMessage?.trim();
  }

  const now = (deps.clock ?? (() => new Date()))();
  const res = await getAdapter("telephony", registry(deps, user.organisationId)).call(
    person.phone,
    fromLine(deps),
    message ? { voicemail: message } : undefined,
  );
  if (!res.ok) {
    const why = (res.error.message || "the phone service did not answer").replace(/[.\s]+$/, "");
    throw new AppError("INTERNAL", `The call could not be placed: ${why}. Try again in a moment.`);
  }
  const state = res.data;
  const startedAt = startOf(state, now);
  const meta = callMeta(state, startedAt, res.logId) as Prisma.InputJsonObject;
  const summary = callSummary(state);

  if (person.accountId) {
    const accountId = person.accountId;
    const event = await withAudit(
      {
        actor: user,
        entity: "EngagementEvent",
        entityId: (e: { id: string }) => e.id,
        action: "CREATE",
        after: (e: Record<string, unknown>) => e,
      },
      () =>
        db.$transaction(async (tx) => {
          const created = await tx.engagementEvent.create({
            data: {
              accountId,
              contactId: target.id,
              type: "CALL",
              title: `Call with ${person.name}`,
              body: summary,
              meta,
              createdById: user.id,
              occurredAt: startedAt,
            },
          });
          await recomputeAccountEngagementScore(tx, accountId, { now });
          return created;
        }),
    );
    return viewOf({ kind: "event", id: event.id }, state, startedAt);
  }

  const logged = await withAudit(
    {
      actor: user,
      entity: "LeadMessage",
      entityId: (m: { id: string }) => m.id,
      action: "CREATE",
      after: (m: Record<string, unknown>) => m,
    },
    () =>
      db.leadMessage.create({
        data: {
          leadId: target.id,
          channel: LeadChannel.PHONE,
          direction: MessageDirection.OUT,
          externalId: state.callId,
          body: summary,
          status: state.ended === false ? "RINGING" : "ENDED",
          sentById: user.id,
          meta,
          sentAt: startedAt,
        },
        select: { id: true, leadId: true, body: true, status: true },
      }),
  );
  if (person.lead && reached(state)) await markLeadReached(user, db, target.id, person.lead, now);
  return viewOf({ kind: "leadMessage", id: logged.id }, state, startedAt);
}

type Stored = {
  body: string;
  meta: Prisma.JsonValue | null;
  /** Null for a lead's call. */
  accountId: string | null;
  leadId: string | null;
};

/** The logged call behind a ref, for someone who may open its record. */
async function findCall(db: TenantClient, user: SessionUser, ref: CallRef): Promise<Stored> {
  if (ref.kind === "event") {
    const e = await db.engagementEvent.findFirst({
      where: { id: ref.id, type: "CALL", account: accountReadFilter(user) },
      select: { body: true, meta: true, accountId: true },
    });
    if (!e) throw new AppError("NOT_FOUND", "That call isn't available.");
    return { body: e.body ?? "", meta: e.meta, accountId: e.accountId, leadId: null };
  }
  const m = await db.leadMessage.findFirst({
    where: { id: ref.id, channel: LeadChannel.PHONE, lead: await leadReadFilter(user) },
    select: { body: true, meta: true, leadId: true },
  });
  if (!m) throw new AppError("NOT_FOUND", "That call isn't available.");
  return { body: m.body, meta: m.meta, accountId: null, leadId: m.leadId };
}

function metaOf(json: Prisma.JsonValue | null): Record<string, unknown> {
  return json && typeof json === "object" && !Array.isArray(json) ? json : {};
}

function stateOf(meta: Record<string, unknown>): { state: CallState; startedAt: Date } {
  const state: CallState = { callId: String(meta.callId ?? ""), ended: meta.ended !== false };
  if (typeof meta.durationSeconds === "number") state.durationSeconds = meta.durationSeconds;
  if (typeof meta.outcome === "string") state.outcome = meta.outcome as CallOutcome;
  if (meta.voicemailLeft === true) state.voicemailLeft = true;
  const at = typeof meta.startedAt === "string" ? new Date(meta.startedAt) : new Date();
  return { state, startedAt: at };
}

async function store(
  db: TenantClient,
  ref: CallRef,
  data: { body: string; meta?: Prisma.InputJsonObject; ended?: boolean },
) {
  if (ref.kind === "event") {
    await db.engagementEvent.update({
      where: { id: ref.id },
      data: { body: data.body, ...(data.meta ? { meta: data.meta } : {}) },
    });
  } else {
    await db.leadMessage.update({
      where: { id: ref.id },
      data: {
        body: data.body,
        ...(data.meta ? { meta: data.meta } : {}),
        ...(data.ended ? { status: "ENDED" } : {}),
      },
    });
  }
}

/**
 * Asks the provider how a call that was still ringing is doing, and writes its length and
 * outcome once it has ended. A call that has ended is returned as it is. A provider that does
 * not answer leaves the call as it was: the next ask tries again.
 */
export async function refreshCall(
  user: SessionUser,
  raw: unknown,
  deps: CallDeps = {},
): Promise<CallView> {
  assertCan(user, "engagement.log");
  const ref = parseInput(callRefSchema, raw);
  const db = tenantDb(user.organisationId);
  const call = await findCall(db, user, ref);
  const meta = metaOf(call.meta);
  const known = stateOf(meta);
  if (known.state.ended !== false || !known.state.callId) {
    return viewOf(ref, known.state, known.startedAt);
  }
  const res = await getAdapter("telephony", registry(deps, user.organisationId)).status(
    known.state.callId,
  );
  if (!res.ok || res.data.ended === false) return viewOf(ref, known.state, known.startedAt);
  const state: CallState = { ...res.data, callId: known.state.callId, ended: true };
  const logId = typeof meta.integrationLogId === "string" ? meta.integrationLogId : null;
  await store(db, ref, {
    body: callSummary(state),
    meta: callMeta(state, known.startedAt, logId) as Prisma.InputJsonObject,
    ended: true,
  });
  if (call.leadId && reached(state)) {
    const lead = await db.lead.findFirst({
      where: { id: call.leadId },
      select: { status: true, firstTouchAt: true },
    });
    if (lead) await markLeadReached(user, db, call.leadId, lead, new Date());
  }
  return viewOf(ref, state, known.startedAt);
}

/**
 * After the call: the rep's note goes under the outcome on the logged call, and the next task
 * is created on the same record through the tasks module (its checks and audit included).
 */
export async function wrapUpCall(user: SessionUser, raw: unknown) {
  assertCan(user, "engagement.log");
  const input = parseInput(wrapUpSchema, raw);
  const db = tenantDb(user.organisationId);
  const call = await findCall(db, user, input.ref);
  const { state } = stateOf(metaOf(call.meta));
  let noted = false;
  if (input.note) {
    const body = withNote(callSummary(state), input.note);
    await withAudit(
      {
        actor: user,
        entity: input.ref.kind === "event" ? "EngagementEvent" : "LeadMessage",
        entityId: input.ref.id,
        action: "UPDATE",
        before: { body: call.body },
        after: { body },
      },
      () => store(db, input.ref, { body }),
    );
    noted = true;
  }
  let taskId: string | null = null;
  if (input.task) {
    const subject = call.leadId
      ? { type: "lead", id: call.leadId }
      : { type: "account", id: call.accountId };
    const task = await createTask(user, subject, { ...input.task, kind: TaskKind.CALL });
    taskId = task.id;
  }
  return { noted, taskId };
}

/** Saves the message this person leaves on voicemail; blank removes it. */
export async function saveVoicemailMessage(user: SessionUser, raw: unknown) {
  assertCan(user, "engagement.log");
  const { message } = parseInput(voicemailSchema, raw);
  const db = tenantDb(user.organisationId);
  await db.membership.updateMany({
    where: { userId: user.id },
    data: { voicemailMessage: message || null },
  });
  return { voicemailMessage: message };
}
