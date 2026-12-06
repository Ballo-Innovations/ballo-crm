// assist module - engagement drafts for the Log engagement form (design system, "AI input modes
// on forms"). Inbound emails, SMS and WhatsApp messages from the last 14 days that mention a
// meeting, demo, event or data-centre tour, and have no engagement of that kind logged on the
// account since, each read into the form's values. Logging one opens the filled form to check;
// nothing is saved here. There is no calendar integration yet, so messages are the only source.

import "server-only";

import { EngagementType } from "@prisma/client";

import { z } from "zod";

import { AppError } from "@/lib/errors";
import { accountReadFilter, assertCan, type RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { fetchCalendar } from "@/modules/integrations/web/fetch-page";

import { accountForEvent, eventValues, parseIcs } from "./calendar";

import { rulesFillMore } from "./service";

const INBOUND = [EngagementType.EMAIL_IN, EngagementType.SMS, EngagementType.WHATSAPP];
const WINDOW_DAYS = 14;
const MAX_DRAFTS = 8;

export type EngagementDraft = {
  /** The message it came from. */
  id: string;
  accountName: string;
  from: string | null;
  at: string;
  channel: EngagementType;
  /** Where it was found: an inbound message, or the person's calendar. */
  origin?: "message" | "calendar";
  snippet: string;
  /** The Log engagement form's values. */
  values: Record<string, string>;
};

export async function engagementDrafts(
  user: RbacUser,
  now: Date = new Date(),
): Promise<EngagementDraft[]> {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const messages = await db.engagementEvent.findMany({
    where: { type: { in: INBOUND }, occurredAt: { gte: since }, account: accountReadFilter(user) },
    orderBy: { occurredAt: "desc" },
    take: 60,
    select: {
      id: true,
      type: true,
      title: true,
      body: true,
      occurredAt: true,
      accountId: true,
      opportunityId: true,
      contactId: true,
      account: {
        select: {
          id: true,
          name: true,
          contacts: { select: { id: true, firstName: true, lastName: true }, take: 200 },
          opportunities: { select: { id: true, name: true }, take: 200 },
        },
      },
      contact: { select: { firstName: true, lastName: true } },
    },
  });
  if (messages.length === 0) return [];

  const logged = await db.engagementEvent.findMany({
    where: {
      accountId: { in: [...new Set(messages.map((m) => m.accountId))] },
      type: {
        in: [
          EngagementType.MEETING,
          EngagementType.DEMO,
          EngagementType.EVENT,
          EngagementType.DC_TOUR,
        ],
      },
      occurredAt: { gte: since },
    },
    select: { accountId: true, type: true, occurredAt: true },
  });

  const drafts: EngagementDraft[] = [];
  for (const m of messages) {
    const text = `${m.title}\n${m.body ?? ""}`.trim();
    const account = {
      id: m.account.id,
      name: m.account.name,
      contacts: m.account.contacts.map((c) => ({
        id: c.id,
        name: `${c.firstName} ${c.lastName}`.trim(),
      })),
      opportunities: m.account.opportunities,
    };
    const v = rulesFillMore("engagement", text, {
      now: m.occurredAt,
      accounts: [account],
      catalogue: [],
      teams: [],
    });
    if (!v.type) continue;
    const already = logged.some(
      (l) =>
        l.accountId === m.accountId &&
        l.type === v.type &&
        // Logged on or after the message's day: the form saves a date, not a time.
        l.occurredAt.getTime() >=
          Date.UTC(
            m.occurredAt.getUTCFullYear(),
            m.occurredAt.getUTCMonth(),
            m.occurredAt.getUTCDate(),
          ),
    );
    if (already) continue;
    drafts.push({
      id: m.id,
      accountName: m.account.name,
      from: m.contact ? `${m.contact.firstName} ${m.contact.lastName}`.trim() : null,
      at: m.occurredAt.toISOString(),
      channel: m.type,
      origin: "message",
      snippet: text.replace(/\s+/g, " ").slice(0, 160),
      values: {
        ...v,
        accountId: m.accountId,
        ...(m.contactId ? { contactId: m.contactId } : {}),
        ...(m.opportunityId ? { opportunityId: m.opportunityId } : {}),
        date: v.date ?? m.occurredAt.toISOString().slice(0, 10),
      },
    });
    if (drafts.length >= MAX_DRAFTS) break;
  }
  return drafts;
}

const LOGGABLE = [
  EngagementType.MEETING,
  EngagementType.DEMO,
  EngagementType.EVENT,
  EngagementType.DC_TOUR,
];

export const calendarInputSchema = z
  .object({
    /** The calendar's private .ics link (Google "Secret address in iCal format", Outlook "ICS"). */
    url: z
      .preprocess(
        (v) => (typeof v === "string" ? v.trim().replace(/^webcal:\/\//i, "https://") : v),
        z.url({ protocol: /^https$/, error: "Use the calendar's private https link." }).max(1000),
      )
      .optional(),
    /** Or the .ics file's text, exported from the calendar. */
    ics: z.string().max(5_000_000).optional(),
  })
  .refine((v) => v.url || v.ics, { message: "Paste the calendar link or choose an .ics file." });

/**
 * Meetings, demos, events and tours in the person's calendar in the last 14 days, with a customer
 * (an attendee who is a contact, an email at the account's domain, or the account's name), and
 * nothing of that kind logged on the account that day. Nothing is saved; nothing is kept.
 */
export async function calendarDrafts(
  user: RbacUser,
  input: z.input<typeof calendarInputSchema>,
  now: Date = new Date(),
  fetcher: typeof fetchCalendar = fetchCalendar,
): Promise<EngagementDraft[]> {
  assertCan(user, "engagement.log");
  const { url, ics } = calendarInputSchema.parse(input);
  let text = ics ?? "";
  if (url) {
    const got = await fetcher(user.organisationId, url);
    if (!got.ok)
      throw new AppError(
        "VALIDATION",
        "Couldn't read that calendar link. Check it is the private .ics link.",
      );
    text = got.page.text;
  }
  if (!text.includes("BEGIN:VCALENDAR"))
    throw new AppError("VALIDATION", "That isn't a calendar (.ics) file.");

  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const events = parseIcs(text).filter((e) => !e.cancelled && e.start >= since && e.start <= now);
  if (events.length === 0) return [];

  const db = tenantDb(user.organisationId);
  const accounts = await db.account.findMany({
    where: accountReadFilter(user),
    select: {
      id: true,
      name: true,
      website: true,
      contacts: { select: { id: true, firstName: true, lastName: true, email: true }, take: 200 },
      opportunities: { select: { id: true, name: true }, take: 200 },
    },
    take: 2000,
  });
  const list = accounts.map((a) => ({
    id: a.id,
    name: a.name,
    website: a.website,
    contacts: a.contacts.map((c) => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      email: c.email,
    })),
    opportunities: a.opportunities,
  }));
  const logged = await db.engagementEvent.findMany({
    where: { type: { in: LOGGABLE }, occurredAt: { gte: new Date(since.getTime() - 86_400_000) } },
    select: { accountId: true, type: true, occurredAt: true },
  });

  const drafts: EngagementDraft[] = [];
  for (const e of events.sort((x, y) => y.start.getTime() - x.start.getTime())) {
    const match = accountForEvent(e, list);
    if (!match) continue;
    const values = eventValues(e, match);
    const already = logged.some(
      (l) =>
        l.accountId === match.account.id &&
        l.type === values.type &&
        l.occurredAt.toISOString().slice(0, 10) === values.date,
    );
    if (already) continue;
    const contact = match.contactId
      ? match.account.contacts.find((c) => c.id === match.contactId)
      : null;
    drafts.push({
      id: `cal:${e.uid}`,
      accountName: match.account.name,
      from: contact?.name ?? null,
      at: e.start.toISOString(),
      channel: values.type as EngagementType,
      origin: "calendar",
      snippet: [e.summary, e.location].filter(Boolean).join(" · ").slice(0, 160),
      values,
    });
    if (drafts.length >= MAX_DRAFTS) break;
  }
  return drafts;
}
