// enquiry module - writes for a call request (page review, option C): the CALL task booked when
// the form is sent, and the visitor's changes from the confirmation (a note for the caller, a new
// number or time, a cancellation and its undo). There is no sign-in: the signed token (token.ts)
// names the organisation, lead and task and is the only key, and a rate limit per caller stands
// in for a role check. The visitor's changes are audited with no actor (the public), inside the
// token's organisation only (ADR-005).

import "server-only";

import { TaskKind, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { DEFAULT_TIME_ZONE, formatDateTime } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { getOrganisationLocale, organisationAccessFor } from "@/lib/organisation";
import { FORM_CLOSED_MESSAGE } from "@/lib/organisation-access";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { fieldErrors } from "@/lib/validation";
import { formatPhone, normalizePhone } from "@/modules/accounts/phone";
import { createRateLimiter, type RateLimiter } from "@/modules/integrations/email-inbound/service";
import { appendNote } from "@/modules/pipeline/intake/service";
import type { IntakeOutcome } from "@/modules/pipeline/intake/types";
import { createTask } from "@/modules/tasks/mutations";
import { dueFields } from "@/modules/tasks/service";
import type { TaskSubject } from "@/modules/tasks/types";

import { enquirySettings } from "./queries";
import { callChangeSchema, ENQUIRY_MESSAGES } from "./schema";
import {
  AFTERNOON_GONE,
  asapSlot,
  callSlot,
  callTaskNote,
  callTaskTitle,
  cancelledLine,
  enquiryPhone,
  isCallbackNote,
  isCancelledByVisitor,
  NOTE_LINE,
  noteLine,
  phoneLine,
  replyBy,
  requestLine,
  setNoteLine,
  slotNote,
  slotView,
  withCallChange,
} from "./service";
import {
  CALLBACK_TOKEN_SECONDS,
  signCallbackToken,
  verifyCallbackToken,
  type CallbackToken,
} from "./token";
import { callbackNoteSchema, callbackTokenSchema, type CallbackResult, type Slot } from "./types";

const secretOf = (secret?: string) => secret ?? getEnv().AUTH_SECRET;
const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

// ---------- Booking the call ----------

const MEMBER_SELECT = {
  role: true,
  teamId: true,
  user: { select: { id: true, email: true, name: true } },
} as const;

type Member = Prisma.MembershipGetPayload<{ select: typeof MEMBER_SELECT }>;

const asSession = (organisationId: string, m: Member): SessionUser => ({
  id: m.user.id,
  email: m.user.email,
  name: m.user.name ?? "",
  organisationId,
  role: m.role,
  teamId: m.teamId,
});

/** The record's owner, when they still sell for the organisation and can take a call. */
async function sellerFor(db: TenantClient, userId: string | null): Promise<SessionUser | null> {
  if (!userId) return null;
  const m = await db.membership.findFirst({
    where: { userId, active: true, role: { in: ["REP", "MANAGER", "ADMIN"] } },
    select: MEMBER_SELECT,
  });
  return m ? asSession(db.organisationId, m) : null;
}

/** Who takes a call nobody owns: the longest-standing manager, else the longest-standing admin. */
async function fallbackSeller(db: TenantClient): Promise<SessionUser | null> {
  for (const role of ["MANAGER", "ADMIN"] as const) {
    const m = await db.membership.findFirst({
      where: { active: true, role },
      orderBy: { createdAt: "asc" },
      select: MEMBER_SELECT,
    });
    if (m) return asSession(db.organisationId, m);
  }
  return null;
}

type CallTarget = { subject: TaskSubject; ownerId: string | null; leadId: string | null };

/** The record the call goes on: the lead, or the account of a caller who is already a contact. */
async function callTarget(db: TenantClient, outcome: IntakeOutcome): Promise<CallTarget | null> {
  if (outcome.kind === "CREATED" || outcome.kind === "MERGED") {
    if (outcome.kind === "CREATED" && outcome.status === "REJECTED") return null;
    const lead = await db.lead.findUnique({
      where: { id: outcome.leadId },
      select: { ownerId: true },
    });
    return lead
      ? { subject: { type: "lead", id: outcome.leadId }, ownerId: lead.ownerId, leadId: outcome.leadId }
      : null;
  }
  if (outcome.kind === "EXISTING_CONTACT") {
    const account = await db.account.findUnique({
      where: { id: outcome.accountId },
      select: { ownerId: true },
    });
    return account
      ? { subject: { type: "account", id: outcome.accountId }, ownerId: account.ownerId, leadId: null }
      : null;
  }
  // Suppressed (do not contact) or refused: nobody is to call.
  return null;
}

/**
 * Makes the task through the tasks module as its owner, so it is theirs and they are not told
 * about their own task. A record with no owner who sells, or one its owner cannot add to, goes
 * to the longest-standing manager (else admin), who can pass it on.
 */
async function createCallTask(
  db: TenantClient,
  target: CallTarget,
  input: Record<string, unknown>,
): Promise<{ id: string } | null> {
  const owner = await sellerFor(db, target.ownerId);
  if (owner) {
    try {
      return await createTask(owner, target.subject, input);
    } catch (err) {
      if (!(err instanceof AppError) || (err.code !== "FORBIDDEN" && err.code !== "NOT_FOUND"))
        throw err;
    }
  }
  const fallback = await fallbackSeller(db);
  return fallback ? createTask(fallback, target.subject, input) : null;
}

/**
 * Books the call a visitor asked for on the website form: a CALL task on the lead (or the
 * account of a known contact) due at the time they picked, with the time and number in its
 * note. Answers the confirmation's token, or null when no call is booked (a suppressed caller).
 * Never throws: the lead is already saved with the call time in its notes.
 */
export async function bookCallback(
  organisationId: string,
  outcome: IntakeOutcome,
  request: { name: string; phone: string; slot: Slot; timeZone: string },
  opts: { now?: Date; secret?: string } = {},
): Promise<string | null> {
  const now = opts.now ?? new Date();
  try {
    const db = tenantDb(organisationId);
    const target = await callTarget(db, outcome);
    if (!target) return null;
    const task = await createCallTask(db, target, {
      title: callTaskTitle(request.name),
      kind: TaskKind.CALL,
      // The task form reads a date and time in Lusaka; this is the same instant.
      ...dueFields(request.slot.dueAt, DEFAULT_TIME_ZONE),
      note: callTaskNote(request.slot, request.phone, request.timeZone),
    });
    if (!task) return null;
    return signCallbackToken(
      {
        organisationId,
        leadId: target.leadId,
        taskId: task.id,
        expires: seconds(now) + CALLBACK_TOKEN_SECONDS,
      },
      secretOf(opts.secret),
    );
  } catch (err) {
    process.stderr.write(`[enquiry] call back not booked for ${organisationId}: ${String(err)}\n`);
    return null;
  }
}

// ---------- Changes from the confirmation ----------

/** 20 changes per 10 minutes per caller; per process, in memory (as the form's own limit). */
const changeLimiter = createRateLimiter({ limit: 20, windowMs: 10 * 60_000 });

export type CallbackOpts = {
  clientKey: string;
  now?: Date;
  /** Checks the token; the app's AUTH_SECRET by default. */
  secret?: string;
  limiter?: RateLimiter;
};

const EXPIRED = "This page has expired. Send a new request, or message us on WhatsApp.";
const GONE = "This call request is no longer open. Send a new one, or message us on WhatsApp.";
const DONE =
  "We have already called about this request. To talk again, send a new one or message us on WhatsApp.";
const CANCELLED = "This call is cancelled. Ask for the call again first.";

const fail = (code: string, message: string, fields?: Record<string, string>): CallbackResult => ({
  ok: false,
  code,
  message,
  ...(fields ? { fields } : {}),
});

const TASK_FIELDS = {
  id: true,
  title: true,
  note: true,
  dueAt: true,
  doneAt: true,
} as const;

type CallTask = Prisma.TaskGetPayload<{ select: typeof TASK_FIELDS }>;

type Opened = { db: TenantClient; token: CallbackToken; task: CallTask; now: Date };

/**
 * The call request a token names, if the token is genuine and current, the organisation still
 * takes requests and the task is still the page's own call on that lead. Anything else is
 * refused with the reason in plain words.
 */
async function openCallback(rawToken: unknown, opts: CallbackOpts): Promise<Opened | CallbackResult> {
  const now = opts.now ?? new Date();
  const limit = (opts.limiter ?? changeLimiter).hit(opts.clientKey, now.getTime());
  if (!limit.ok) {
    return fail("RATE_LIMITED", "You have made a few changes already. Try again in a few minutes.");
  }
  const parsed = callbackTokenSchema.safeParse(rawToken);
  const token = parsed.success
    ? verifyCallbackToken(parsed.data, secretOf(opts.secret), seconds(now))
    : null;
  if (!token) return fail("EXPIRED", EXPIRED);
  if ((await organisationAccessFor(token.organisationId, now)) !== "FULL") {
    return fail("FORBIDDEN", FORM_CLOSED_MESSAGE);
  }
  const db = tenantDb(token.organisationId);
  const task = await db.task.findFirst({
    where: { id: token.taskId, kind: TaskKind.CALL, leadId: token.leadId },
    select: TASK_FIELDS,
  });
  if (!task || !isCallbackNote(task.note)) return fail("NOT_FOUND", GONE);
  return { db, token, task, now };
}

/** Why a closed call cannot be changed: they cancelled it, or a rep has made it. */
const closedReason = (task: CallTask) =>
  fail("CONFLICT", isCancelledByVisitor(task.note) ? CANCELLED : DONE);

async function writeTask(
  o: Opened,
  data: { title?: string; note?: string; dueAt?: Date; doneAt?: Date | null },
): Promise<CallTask> {
  // A new due time is a new reminder for the caller.
  const moved = data.dueAt !== undefined && data.dueAt.getTime() !== o.task.dueAt.getTime();
  return withAudit<CallTask>(
    {
      actor: null,
      organisationId: o.token.organisationId,
      entity: "Task",
      entityId: o.task.id,
      action: "UPDATE",
      before: o.task,
      after: (t: CallTask) => t,
    },
    () =>
      o.db.task.update({
        where: { id: o.task.id },
        data: { ...data, ...(moved ? { dueNotifiedAt: null } : {}) },
        select: TASK_FIELDS,
      }),
  );
}

const LEAD_FIELDS = {
  id: true,
  notes: true,
  phone: true,
  contactName: true,
  intake: true,
  firstTouchAt: true,
} as const;

type CallLead = Prisma.LeadGetPayload<{ select: typeof LEAD_FIELDS }>;

/** Writes what the visitor did on the lead's notes, with any change that comes with it. */
async function recordOnLead(
  o: Opened,
  line: string,
  change: (lead: CallLead) => Prisma.LeadUpdateInput = () => ({}),
): Promise<void> {
  if (!o.token.leadId) return;
  const lead = await o.db.lead.findUnique({ where: { id: o.token.leadId }, select: LEAD_FIELDS });
  if (!lead) return;
  const shown = { notes: true, phone: true, contactName: true, slaDueAt: true } as const;
  await withAudit(
    {
      actor: null,
      organisationId: o.token.organisationId,
      entity: "Lead",
      entityId: lead.id,
      action: "UPDATE",
      before: { notes: lead.notes, phone: lead.phone, contactName: lead.contactName },
      after: (l: unknown) => l,
    },
    () =>
      o.db.lead.update({
        where: { id: lead.id },
        data: { notes: appendNote(lead.notes, line), ...change(lead) },
        select: shown,
      }),
  );
}

/** The call request kept on the lead's intake, changed (left alone when it has none). */
function callPatch(lead: CallLead, change: Record<string, unknown>): Prisma.LeadUpdateInput {
  const intake = withCallChange(lead.intake, change);
  return intake ? { intake: intake as Prisma.InputJsonValue } : {};
}

const stamp = (at: Date, timeZone: string) => formatDateTime(at, { timeZone, homeZone: timeZone });

/** "Add a note for the caller": saved on the task; an empty note takes it away (Undo). */
export async function saveCallbackNote(
  rawToken: unknown,
  raw: unknown,
  opts: CallbackOpts,
): Promise<CallbackResult> {
  const o = await openCallback(rawToken, opts);
  if ("ok" in o) return o;
  if (o.task.doneAt) return closedReason(o.task);
  const parsed = callbackNoteSchema.safeParse(raw);
  if (!parsed.success) return fail("VALIDATION", "Check the note.", fieldErrors(parsed.error));
  const { note } = parsed.data;
  await writeTask(o, {
    note: setNoteLine(o.task.note, NOTE_LINE.visitor, note ? `${NOTE_LINE.visitor}${note}` : null),
  });
  return { ok: true };
}

/**
 * "Change the number": the same task and lead get the new number, name and time. The lead's
 * own number and name change only where they came from this request, so a rep's edit stays.
 */
export async function changeCallback(
  rawToken: unknown,
  raw: unknown,
  opts: CallbackOpts,
): Promise<CallbackResult> {
  const o = await openCallback(rawToken, opts);
  if ("ok" in o) return o;
  if (o.task.doneAt) return closedReason(o.task);
  const parsed = callChangeSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("VALIDATION", "Check the highlighted fields.", fieldErrors(parsed.error));
  }
  const { contactName, when } = parsed.data;
  const phone = parsed.data.phone ? enquiryPhone(parsed.data.phone) : null;
  if (!phone) {
    return fail("VALIDATION", "Check the highlighted fields.", { phone: ENQUIRY_MESSAGES.phoneBad });
  }
  const s = await enquirySettings(o.token.organisationId);
  const slot = callSlot(when, o.now, s.responseMinutes, s.hours, s.timeZone);
  if (!slot) return fail("VALIDATION", "Check the highlighted fields.", { when: AFTERNOON_GONE });

  const oldPhone = normalizePhone(noteLine(o.task.note, NOTE_LINE.phone) ?? "");
  const oldName = o.task.title.startsWith("Call back ") ? o.task.title.slice(10) : null;
  const note = setNoteLine(
    setNoteLine(o.task.note, NOTE_LINE.request, requestLine(slot, s.timeZone)),
    NOTE_LINE.phone,
    phoneLine(phone),
  );
  await writeTask(o, { title: callTaskTitle(contactName), note, dueAt: slot.dueAt });

  const reply = replyBy(o.now, s.responseMinutes, s.hours, s.timeZone);
  await recordOnLead(
    o,
    `Call back changed on the website form: ${formatPhone(phone)}, ${slotNote(slot, s.timeZone)}.`,
    (lead) => {
      const fromRequest = lead.phone === null || lead.phone === oldPhone;
      return {
        ...(fromRequest ? { phone } : {}),
        ...(fromRequest && oldName !== null && lead.contactName === oldName
          ? { contactName }
          : {}),
        // Nobody has answered yet: the reply is now due by the new time.
        ...(lead.firstTouchAt ? {} : { slaDueAt: slot.dueAt > reply ? slot.dueAt : reply }),
        ...callPatch(lead, { ...slotView(slot), phone }),
      };
    },
  );
  return { ok: true, slot: slotView(slot), phone, name: contactName };
}

/** "Cancel the call": the task is closed with a note saying so, and the lead records it. */
export async function cancelCallback(rawToken: unknown, opts: CallbackOpts): Promise<CallbackResult> {
  const o = await openCallback(rawToken, opts);
  if ("ok" in o) return o;
  if (o.task.doneAt) return isCancelledByVisitor(o.task.note) ? { ok: true } : closedReason(o.task);
  const { timeZone } = await getOrganisationLocale(o.token.organisationId);
  await writeTask(o, {
    note: setNoteLine(o.task.note, NOTE_LINE.cancelled, cancelledLine(o.now, timeZone)),
    doneAt: o.now,
  });
  await recordOnLead(
    o,
    `Call back cancelled by them on the website form, ${stamp(o.now, timeZone)}.`,
    (lead) => callPatch(lead, { status: "CANCELLED" }),
  );
  return { ok: true };
}

/**
 * Undo, or "Ask for the call again": the task opens again. A call time that has gone by meanwhile
 * is booked again for as soon as we can, and the new time is answered.
 */
export async function restoreCallback(
  rawToken: unknown,
  opts: CallbackOpts,
): Promise<CallbackResult> {
  const o = await openCallback(rawToken, opts);
  if ("ok" in o) return o;
  if (!o.task.doneAt) return { ok: true };
  if (!isCancelledByVisitor(o.task.note)) return closedReason(o.task);
  const s = await enquirySettings(o.token.organisationId);
  const slot =
    o.task.dueAt > o.now ? null : asapSlot(o.now, s.responseMinutes, s.hours, s.timeZone);
  const reopened = setNoteLine(o.task.note, NOTE_LINE.cancelled, null);
  await writeTask(o, {
    note: slot ? setNoteLine(reopened, NOTE_LINE.request, requestLine(slot, s.timeZone)) : reopened,
    doneAt: null,
    ...(slot ? { dueAt: slot.dueAt } : {}),
  });
  await recordOnLead(
    o,
    `Call back asked for again on the website form, ${stamp(o.now, s.timeZone)}${
      slot ? `: ${slotNote(slot, s.timeZone)}` : ""
    }.`,
    (lead) => callPatch(lead, { status: "REQUESTED", ...(slot ? slotView(slot) : {}) }),
  );
  return slot ? { ok: true, slot: slotView(slot) } : { ok: true };
}
