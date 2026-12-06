// events module - types and input schemas (E21-13).

import { z } from "zod";

import type { AttendanceSummary } from "./service";

const text = (label: string, max: number) =>
  z
    .string({ error: `Enter the ${label}.` })
    .trim()
    .min(1, `Enter the ${label}.`)
    .max(max, `Keep the ${label} under ${max} characters.`);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters.`)
    .optional()
    .transform((v) => (v ? v : null));

/** "2026-12-13T09:00", a wall-clock time in the organisation's zone, from a datetime field. */
const wallTime = z
  .string({ error: "Pick a date and time." })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Pick a date and time.");

export const eventInputSchema = z
  .object({
    title: text("title", 120),
    kind: text("kind", 60),
    startsAt: wallTime,
    endsAt: z
      .union([wallTime, z.literal("")])
      .optional()
      .transform((v) => (v ? v : null)),
    place: optionalText(160),
    capacity: z
      .union([z.literal(""), z.coerce.number().int("Enter a whole number.").min(1).max(100_000)])
      .optional()
      .transform((v) => (v === "" || v === undefined ? null : v)),
  })
  .refine((e) => !e.endsAt || e.endsAt > e.startsAt, {
    path: ["endsAt"],
    message: "End after the start.",
  });
export type EventInput = z.input<typeof eventInputSchema>;

/** The public self check-in form. */
export const selfCheckInSchema = z.object({
  name: text("name", 120),
  phone: optionalText(40),
});

export type EventRow = {
  id: string;
  title: string;
  kind: string;
  startsAt: Date;
  endsAt: Date | null;
  place: string | null;
  capacity: number | null;
  summary: AttendanceSummary;
};

export type AttendeeRow = {
  id: string;
  contactId: string | null;
  accountId: string | null;
  name: string;
  phone: string | null;
  status: "REGISTERED" | "ATTENDED";
  source: string;
  checkedInAt: Date | null;
};

export type EventDetail = EventRow & {
  checkInToken: string;
  attendees: AttendeeRow[];
};

export type PersonOption = { id: string; name: string; detail: string };
