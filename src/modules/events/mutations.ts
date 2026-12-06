// events module - writes (E21-13). Each one checks the role, validates and is audited; the
// public self check-in resolves its organisation from the link's token.

import "server-only";

import { randomBytes } from "node:crypto";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { zonedTime } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { eventForCheckInToken, getOrganisationLocale } from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { fullName } from "./queries";
import { checkInOpen, matchAttendee, phoneKey } from "./service";
import { eventInputSchema, selfCheckInSchema } from "./types";

/** "2026-12-13T09:30" in the organisation's zone, as the UTC instant. */
function wallToUtc(wall: string, timeZone: string): Date {
  const [day, time] = wall.split("T") as [string, string];
  const [h, m] = time.split(":").map(Number) as [number, number];
  return new Date(zonedTime(day, h, timeZone).getTime() + m * 60_000);
}

async function eventData(user: SessionUser, raw: unknown) {
  const input = parseInput(eventInputSchema, raw);
  const { timeZone } = await getOrganisationLocale(user.organisationId);
  return {
    title: input.title,
    kind: input.kind,
    startsAt: wallToUtc(input.startsAt, timeZone),
    endsAt: input.endsAt ? wallToUtc(input.endsAt, timeZone) : null,
    place: input.place,
    capacity: input.capacity,
  };
}

async function existingEvent(db: TenantClient, id: string) {
  const e = await db.event.findUnique({
    where: { id },
    select: { id: true, title: true, kind: true, startsAt: true, capacity: true },
  });
  if (!e) throw new AppError("NOT_FOUND", "That event isn't available.");
  return e;
}

export async function createEvent(user: SessionUser, raw: unknown) {
  assertCan(user, "engagement.log");
  const data = await eventData(user, raw);
  const db = tenantDb(user.organisationId);
  return withAudit(
    {
      actor: user,
      entity: "Event",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: () => data,
    },
    () =>
      db.event.create({
        data: {
          ...data,
          checkInToken: randomBytes(24).toString("base64url"),
          createdById: user.id,
        },
        select: { id: true },
      }),
  );
}

export async function updateEvent(user: SessionUser, id: string, raw: unknown) {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const before = await existingEvent(db, id);
  const data = await eventData(user, raw);
  return withAudit(
    { actor: user, entity: "Event", entityId: id, action: "UPDATE", before, after: data },
    () => db.event.update({ where: { id }, data, select: { id: true } }),
  );
}

export async function deleteEvent(user: SessionUser, id: string) {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const before = await existingEvent(db, id);
  await withAudit(
    { actor: user, entity: "Event", entityId: id, action: "DELETE", before, after: null },
    () => db.event.delete({ where: { id }, select: { id: true } }),
  );
}

/** The person, for an attendance row: name and phone as they are now. */
async function person(db: TenantClient, contactId: string) {
  const c = await db.contact.findUnique({
    where: { id: contactId },
    select: { id: true, firstName: true, lastName: true, phone: true, accountId: true },
  });
  if (!c) throw new AppError("NOT_FOUND", "That person isn't available.");
  return { ...c, name: fullName(c) };
}

/** Attendance feeds engagement: one EVENT entry on the person's record per event attended. */
async function logAttendance(
  db: TenantClient,
  event: { id: string; title: string; kind: string },
  who: { contactId: string; accountId: string },
  at: Date,
  createdById: string | null,
) {
  const already = await db.engagementEvent.findFirst({
    where: {
      contactId: who.contactId,
      type: "EVENT",
      meta: { path: ["eventId"], equals: event.id },
    },
    select: { id: true },
  });
  if (already) return;
  await db.engagementEvent.create({
    data: {
      accountId: who.accountId,
      contactId: who.contactId,
      type: "EVENT",
      title: `Attended ${event.title}`,
      body: event.kind,
      occurredAt: at,
      createdById,
      meta: { eventId: event.id },
    },
  });
}

/** Registers someone ahead of the event, if there is room. Already on the list: unchanged. */
export async function registerPerson(user: SessionUser, eventId: string, contactId: string) {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const event = await existingEvent(db, eventId);
  const who = await person(db, contactId);
  const on = await db.eventAttendance.findFirst({
    where: { eventId, contactId },
    select: { id: true },
  });
  if (on) return on;
  if (event.capacity !== null) {
    const count = await db.eventAttendance.count({ where: { eventId } });
    if (count >= event.capacity) {
      throw new AppError("CONFLICT", `${event.title} is full: ${event.capacity} places are taken.`);
    }
  }
  return withAudit(
    {
      actor: user,
      entity: "EventAttendance",
      entityId: (a: { id: string }) => a.id,
      action: "CREATE",
      after: { eventId, contactId, status: "REGISTERED" },
    },
    () =>
      db.eventAttendance.create({
        data: { eventId, contactId, name: who.name, phone: who.phone, source: "REGISTER" },
        select: { id: true },
      }),
  );
}

/**
 * Staff check someone in by tapping their name. Works whether or not they registered, and
 * twice is the same as once. A full event still lets a registered person in.
 */
export async function checkInPerson(
  user: SessionUser,
  eventId: string,
  contactId: string,
  now: Date = new Date(),
) {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const event = await existingEvent(db, eventId);
  const who = await person(db, contactId);
  const on = await db.eventAttendance.findFirst({
    where: { eventId, contactId },
    select: { id: true, status: true },
  });
  if (on?.status === "ATTENDED") return { id: on.id };
  const saved = await withAudit(
    {
      actor: user,
      entity: "EventAttendance",
      entityId: (a: { id: string }) => a.id,
      action: on ? "UPDATE" : "CREATE",
      before: on ? { status: on.status } : null,
      after: { eventId, contactId, status: "ATTENDED" },
    },
    () =>
      on
        ? db.eventAttendance.update({
            where: { id: on.id },
            data: { status: "ATTENDED", checkedInAt: now },
            select: { id: true },
          })
        : db.eventAttendance.create({
            data: {
              eventId,
              contactId,
              name: who.name,
              phone: who.phone,
              status: "ATTENDED",
              source: "STAFF",
              checkedInAt: now,
            },
            select: { id: true },
          }),
  );
  await logAttendance(db, event, { contactId, accountId: who.accountId }, now, user.id);
  return saved;
}

async function attendance(db: TenantClient, id: string) {
  const a = await db.eventAttendance.findUnique({
    where: { id },
    select: { id: true, eventId: true, contactId: true, status: true, name: true },
  });
  if (!a) throw new AppError("NOT_FOUND", "That check-in isn't available.");
  return a;
}

/** Takes someone off an event's list, and the engagement their check-in logged. */
export async function removeAttendee(user: SessionUser, attendanceId: string) {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const before = await attendance(db, attendanceId);
  await withAudit(
    {
      actor: user,
      entity: "EventAttendance",
      entityId: attendanceId,
      action: "DELETE",
      before,
      after: null,
    },
    async () => {
      await db.eventAttendance.delete({ where: { id: attendanceId } });
      if (before.contactId) {
        await db.engagementEvent.deleteMany({
          where: {
            contactId: before.contactId,
            type: "EVENT",
            meta: { path: ["eventId"], equals: before.eventId },
          },
        });
      }
    },
  );
}

/** Links a walk-in (a self check-in that matched no one) to a person, logging their visit. */
export async function linkWalkIn(user: SessionUser, attendanceId: string, contactId: string) {
  assertCan(user, "engagement.log");
  const db = tenantDb(user.organisationId);
  const before = await attendance(db, attendanceId);
  if (before.contactId) throw new AppError("CONFLICT", "This check-in already has a person.");
  const who = await person(db, contactId);
  if (await db.eventAttendance.findFirst({ where: { eventId: before.eventId, contactId } })) {
    throw new AppError("CONFLICT", `${who.name} is already on this list.`);
  }
  const event = await existingEvent(db, before.eventId);
  await withAudit(
    {
      actor: user,
      entity: "EventAttendance",
      entityId: attendanceId,
      action: "UPDATE",
      before: { contactId: null },
      after: { contactId },
    },
    () =>
      db.eventAttendance.update({
        where: { id: attendanceId },
        data: { contactId, name: who.name },
        select: { id: true },
      }),
  );
  if (before.status === "ATTENDED") {
    await logAttendance(db, event, { contactId, accountId: who.accountId }, new Date(), user.id);
  }
}

export type SelfCheckInResult = { name: string; matched: boolean; already: boolean };

/**
 * The public self check-in (the QR code's link): the person gives their name and phone. A
 * match is checked in as themselves; anyone else is kept as a walk-in for staff to link.
 */
export async function selfCheckIn(
  token: string,
  raw: unknown,
  now: Date = new Date(),
): Promise<SelfCheckInResult> {
  const event = await eventForCheckInToken(token);
  if (!event) throw new AppError("NOT_FOUND", "This check-in link isn't valid.");
  if (!checkInOpen(event, now)) {
    throw new AppError("VALIDATION", "Check-in for this event is not open right now.");
  }
  const input = parseInput(selfCheckInSchema, raw);
  const db = tenantDb(event.organisationId);
  const key = phoneKey(input.phone);
  const words = input.name.split(/\s+/).filter(Boolean);
  const found = await db.contact.findMany({
    where: {
      OR: [
        ...(key ? [{ phone: { endsWith: key.slice(-7) } }] : []),
        ...(words.length >= 2
          ? [
              {
                firstName: { equals: words[0], mode: "insensitive" as const },
                lastName: { equals: words.slice(1).join(" "), mode: "insensitive" as const },
              },
            ]
          : []),
      ],
    },
    take: 20,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      phone: true,
      email: true,
      accountId: true,
    },
  });
  const contactId = matchAttendee(
    found.map((c) => ({ id: c.id, name: fullName(c), phone: c.phone, email: c.email })),
    input,
  );
  const match = found.find((c) => c.id === contactId);

  if (match) {
    const on = await db.eventAttendance.findFirst({
      where: { eventId: event.id, contactId: match.id },
      select: { id: true, status: true },
    });
    if (on?.status === "ATTENDED") return { name: fullName(match), matched: true, already: true };
    await withAudit(
      {
        actor: null,
        organisationId: event.organisationId,
        entity: "EventAttendance",
        entityId: (a: { id: string }) => a.id,
        action: on ? "UPDATE" : "CREATE",
        after: { eventId: event.id, contactId: match.id, status: "ATTENDED", source: "SELF" },
      },
      () =>
        on
          ? db.eventAttendance.update({
              where: { id: on.id },
              data: { status: "ATTENDED", checkedInAt: now },
              select: { id: true },
            })
          : db.eventAttendance.create({
              data: {
                eventId: event.id,
                contactId: match.id,
                name: fullName(match),
                phone: match.phone,
                status: "ATTENDED",
                source: "SELF",
                checkedInAt: now,
              },
              select: { id: true },
            }),
    );
    await logAttendance(db, event, { contactId: match.id, accountId: match.accountId }, now, null);
    return { name: fullName(match), matched: true, already: false };
  }

  await withAudit(
    {
      actor: null,
      organisationId: event.organisationId,
      entity: "EventAttendance",
      entityId: (a: { id: string }) => a.id,
      action: "CREATE",
      after: { eventId: event.id, name: input.name, status: "ATTENDED", source: "SELF" },
    },
    () =>
      db.eventAttendance.create({
        data: {
          eventId: event.id,
          name: input.name,
          phone: input.phone,
          status: "ATTENDED",
          source: "SELF",
          checkedInAt: now,
        },
        select: { id: true },
      }),
  );
  return { name: input.name, matched: false, already: false };
}
