"use server";

// events module - server actions (E21-13): the session user -> the checked, audited write.

import { headers } from "next/headers";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { clientKey, createRateLimiter } from "@/modules/integrations/email-inbound/service";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  checkInPerson,
  createEvent,
  deleteEvent,
  linkWalkIn,
  registerPerson,
  removeAttendee,
  selfCheckIn,
  updateEvent,
} from "./mutations";
import { getEvent, searchPeople } from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function createEventAction(input: Record<string, string>) {
  return run((user) => createEvent(user, input));
}

export async function updateEventAction(id: string, input: Record<string, string>) {
  return run((user) => updateEvent(user, id, input));
}

export async function deleteEventAction(id: string) {
  return run((user) => deleteEvent(user, id));
}

export async function getEventAction(id: string) {
  return run(async (user) => {
    const e = await getEvent(user, id);
    if (!e) throw new AppError("NOT_FOUND", "That event isn't available.");
    return e;
  });
}

export async function searchPeopleAction(eventId: string, q: string) {
  return run((user) => searchPeople(user, eventId, q));
}

export async function checkInAction(eventId: string, contactId: string) {
  return run((user) => checkInPerson(user, eventId, contactId));
}

export async function registerAction(eventId: string, contactId: string) {
  return run((user) => registerPerson(user, eventId, contactId));
}

export async function removeAttendeeAction(attendanceId: string) {
  return run((user) => removeAttendee(user, attendanceId));
}

export async function linkWalkInAction(attendanceId: string, contactId: string) {
  return run((user) => linkWalkIn(user, attendanceId, contactId));
}

/** Twenty check-ins a minute from one address: a family at one phone, not a script. */
const checkInLimiter = createRateLimiter({ limit: 20, windowMs: 60_000 });

/** The public self check-in: no session, rate-limited by address. */
export async function selfCheckInAction(token: string, input: Record<string, string>) {
  try {
    if (!checkInLimiter.hit(`checkin:${clientKey(await headers())}`).ok) {
      throw new AppError("CONFLICT", "Too many check-ins from here. Try again in a minute.");
    }
    return { ok: true as const, data: await selfCheckIn(token, input) };
  } catch (err) {
    return { ok: false as const, ...errorResponse(err).body };
  }
}
