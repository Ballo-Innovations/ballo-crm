// calls module (E14-11) - reads: the call list and the caller's own settings. Through tenantDb
// for the user's organisation, behind the same row filters as the records themselves.

import "server-only";

import { TaskKind, type LeadStatus } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { accountReadFilter, can } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { leadReadFilter, REVIEWED_ONLY } from "@/modules/pipeline/queries";
import { LEAD_STATUSES, OPEN_LEAD_STATUSES } from "@/modules/pipeline/types";
import { blockedBy, dncKeysFor } from "@/modules/privacy/service";
import { taskReadFilter } from "@/modules/tasks/queries";

import { voicemailSupported, type CallDeps } from "./mutations";
import { dedupeByPhone } from "./service";
import {
  CALL_LIST_MAX,
  callListSchema,
  type CallList,
  type CallListItem,
  type CallSettings,
} from "./types";

type Draft = Omit<CallListItem, "blocked"> & { email: string | null };

/** Marks the people on the do-not-contact list, with one query for the whole list. */
async function markBlocked(db: TenantClient, drafts: Draft[]): Promise<CallListItem[]> {
  const keys = drafts.flatMap((d) => dncKeysFor({ phone: d.phone, email: d.email }));
  const listed = keys.length
    ? await db.doNotContact.findMany({
        where: { OR: keys.map((k) => ({ kind: k.kind, value: k.value })) },
        select: { kind: true, value: true },
      })
    : [];
  return drafts.map(({ email, ...d }) => ({
    ...d,
    blocked: blockedBy(listed, { phone: d.phone, email }) !== null,
  }));
}

async function leadList(
  db: TenantClient,
  user: SessionUser,
  q: string,
  statuses: LeadStatus[],
): Promise<{ drafts: Draft[]; withoutPhone: number; capped: boolean }> {
  const where = {
    AND: [
      await leadReadFilter(user),
      REVIEWED_ONLY,
      { status: { in: statuses.length ? statuses : [...OPEN_LEAD_STATUSES] } },
      ...(q
        ? [
            {
              OR: [
                { company: { contains: q, mode: "insensitive" as const } },
                { contactName: { contains: q, mode: "insensitive" as const } },
              ],
            },
          ]
        : []),
    ],
  };
  const [rows, total, withoutPhone] = await Promise.all([
    db.lead.findMany({
      where: { AND: [where, { phone: { not: null } }, { NOT: { phone: "" } }] },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: CALL_LIST_MAX,
      select: { id: true, company: true, contactName: true, phone: true, email: true },
    }),
    db.lead.count({ where }),
    db.lead.count({ where: { AND: [where, { OR: [{ phone: null }, { phone: "" }] }] } }),
  ]);
  return {
    drafts: rows.map((l) => ({
      key: `lead:${l.id}`,
      target: { type: "lead" as const, id: l.id },
      name: l.contactName || l.company,
      about: l.contactName ? l.company : null,
      phone: l.phone ?? "",
      email: l.email,
      task: null,
    })),
    withoutPhone,
    capped: total - withoutPhone > rows.length,
  };
}

/** The user's own open call tasks that are due by the end of today, oldest first. */
async function taskList(
  db: TenantClient,
  user: SessionUser,
  now: Date,
): Promise<{ drafts: Draft[]; withoutPhone: number; capped: boolean }> {
  const endOfDay = new Date(now.getTime() + 24 * 3_600_000);
  const person = {
    select: { id: true, firstName: true, lastName: true, phone: true, email: true },
  };
  const account = {
    select: {
      name: true,
      contacts: {
        where: { AND: [{ phone: { not: null } }, { NOT: { phone: "" } }] },
        orderBy: { id: "asc" as const },
        take: 1,
        ...person,
      },
    },
  };
  const tasks = await db.task.findMany({
    where: {
      AND: [
        await taskReadFilter(user),
        { ownerId: user.id, doneAt: null, kind: TaskKind.CALL, dueAt: { lte: endOfDay } },
        // A task on an account or a deal is only callable through an account the person can open.
        {
          OR: [
            { leadId: { not: null } },
            { account: accountReadFilter(user) },
            { opportunity: { account: accountReadFilter(user) } },
          ],
        },
      ],
    },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take: CALL_LIST_MAX + 1,
    select: {
      id: true,
      title: true,
      dueAt: true,
      lead: {
        select: { id: true, company: true, contactName: true, phone: true, email: true },
      },
      account,
      opportunity: { select: { account } },
    },
  });
  const drafts: Draft[] = [];
  let withoutPhone = 0;
  for (const t of tasks.slice(0, CALL_LIST_MAX)) {
    const task = { id: t.id, title: t.title, dueAt: t.dueAt.toISOString() };
    const acc = t.account ?? t.opportunity?.account ?? null;
    const contact = acc?.contacts[0];
    if (t.lead?.phone) {
      drafts.push({
        key: `task:${t.id}`,
        target: { type: "lead", id: t.lead.id },
        name: t.lead.contactName || t.lead.company,
        about: t.lead.contactName ? t.lead.company : null,
        phone: t.lead.phone,
        email: t.lead.email,
        task,
      });
    } else if (acc && contact?.phone) {
      drafts.push({
        key: `task:${t.id}`,
        target: { type: "contact", id: contact.id },
        name: `${contact.firstName} ${contact.lastName}`.trim(),
        about: acc.name,
        phone: contact.phone,
        email: contact.email,
        task,
      });
    } else {
      withoutPhone += 1;
    }
  }
  return { drafts, withoutPhone, capped: tasks.length > CALL_LIST_MAX };
}

/**
 * The people to call one after another: the leads a filter matches, or the user's call tasks
 * that are due. Only people with a number are listed; those on the do-not-contact list are
 * shown as such and skipped.
 */
export async function getCallList(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<CallList> {
  const input = parseInput(callListSchema, raw);
  if (!can(user, "engagement.log")) {
    return { source: input.source, items: [], withoutPhone: 0, capped: false };
  }
  const db = tenantDb(user.organisationId);
  const statuses = (input.status ?? []).filter((s): s is LeadStatus =>
    (LEAD_STATUSES as string[]).includes(s),
  );
  const found =
    input.source === "leads"
      ? await leadList(db, user, input.q ?? "", statuses)
      : await taskList(db, user, now);
  // A lead list calls one number once; each task stays, since each is its own thing to do.
  const items = await markBlocked(db, found.drafts);
  return {
    source: input.source,
    items: input.source === "leads" ? dedupeByPhone(items) : items,
    withoutPhone: found.withoutPhone,
    capped: found.capped,
  };
}

/** What the call dialog needs to know about the caller. */
export async function getCallSettings(
  user: SessionUser,
  deps: CallDeps = {},
): Promise<CallSettings> {
  const canCall = can(user, "engagement.log");
  const member = canCall
    ? await tenantDb(user.organisationId).membership.findFirst({
        where: { userId: user.id },
        select: { voicemailMessage: true },
      })
    : null;
  return {
    canCall,
    voicemailMessage: member?.voicemailMessage ?? "",
    voicemailSupported: voicemailSupported(deps),
    live: process.env.INTEGRATION_MODE === "live" && !!process.env.TELEPHONY_API_URL,
  };
}
