// events module - reads (E21-13). Every read is for the signed-in user's organisation.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { attendanceSummary, lapsedAttendees } from "./service";
import type { AttendeeRow, EventDetail, EventRow, PersonOption } from "./types";

const EVENT = {
  id: true,
  title: true,
  kind: true,
  startsAt: true,
  endsAt: true,
  place: true,
  capacity: true,
} as const;

const PAGE = 50;

export const fullName = (p: { firstName: string; lastName: string }) =>
  `${p.firstName} ${p.lastName}`.trim();

/** Upcoming events soonest first, or past events newest first, with their attendance. */
export async function listEvents(
  user: SessionUser,
  when: "upcoming" | "past",
  now: Date = new Date(),
): Promise<EventRow[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  // An event that started in the last six hours is still "upcoming": it may be on now.
  const cut = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  const rows = await db.event.findMany({
    where: when === "upcoming" ? { startsAt: { gte: cut } } : { startsAt: { lt: cut } },
    orderBy: { startsAt: when === "upcoming" ? "asc" : "desc" },
    take: PAGE,
    select: { ...EVENT, attendances: { select: { status: true } } },
  });
  return rows.map(({ attendances, ...e }) => ({
    ...e,
    summary: attendanceSummary(attendances, e.capacity),
  }));
}

/** One event with everyone registered or checked in, names first. Null when not found. */
export async function getEvent(user: SessionUser, id: string): Promise<EventDetail | null> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const e = await db.event.findUnique({
    where: { id },
    select: {
      ...EVENT,
      checkInToken: true,
      attendances: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          contactId: true,
          contact: { select: { accountId: true } },
          name: true,
          phone: true,
          status: true,
          source: true,
          checkedInAt: true,
        },
      },
    },
  });
  if (!e) return null;
  const { attendances, ...rest } = e;
  const attendees: AttendeeRow[] = attendances.map(({ contact, ...a }) => ({
    ...a,
    accountId: contact?.accountId ?? null,
  }));
  return { ...rest, attendees, summary: attendanceSummary(attendances, rest.capacity) };
}

/** People to tap in: contacts whose name matches, not already on this event's list. */
export async function searchPeople(
  user: SessionUser,
  eventId: string,
  q: string,
): Promise<PersonOption[]> {
  assertCan(user, "engagement.log");
  const term = q.trim();
  if (term.length < 2) return [];
  const db = tenantDb(user.organisationId);
  const people = await db.contact.findMany({
    where: {
      AND: term.split(/\s+/).map((w) => ({
        OR: [
          { firstName: { contains: w, mode: "insensitive" as const } },
          { lastName: { contains: w, mode: "insensitive" as const } },
        ],
      })),
      eventAttendances: { none: { eventId } },
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: 12,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      account: { select: { name: true } },
    },
  });
  return people.map((p) => {
    const name = fullName(p);
    return {
      id: p.id,
      name,
      detail: [p.account.name !== name ? p.account.name : null, p.phone]
        .filter(Boolean)
        .join(" · "),
    };
  });
}

/**
 * E21-05: regulars who stopped coming, from the last ten past events: at two or more of the
 * earlier ones and at none of the last two.
 */
export async function lapsedPeople(
  organisationId: string,
  now: Date = new Date(),
): Promise<{ contactId: string; name: string; accountId: string; attendedBefore: number }[]> {
  const db = tenantDb(organisationId);
  const events = await db.event.findMany({
    where: { startsAt: { lt: now } },
    orderBy: { startsAt: "desc" },
    take: 10,
    select: {
      id: true,
      attendances: {
        where: { status: "ATTENDED", contactId: { not: null } },
        select: { contactId: true },
      },
    },
  });
  const lapsed = lapsedAttendees(
    events.map((e) => ({ id: e.id, attended: e.attendances.map((a) => a.contactId!) })),
    { missed: 2, before: 2 },
  );
  if (!lapsed.length) return [];
  const people = await db.contact.findMany({
    where: { id: { in: lapsed.map((l) => l.contactId) } },
    select: { id: true, firstName: true, lastName: true, accountId: true },
  });
  const byId = new Map(people.map((p) => [p.id, p]));
  return lapsed.flatMap((l) => {
    const p = byId.get(l.contactId);
    return p
      ? [
          {
            contactId: p.id,
            name: fullName(p),
            accountId: p.accountId,
            attendedBefore: l.attendedBefore,
          },
        ]
      : [];
  });
}
