// publicpages module - the rules (E21-12): checking answers and working out open booking slots.
// Pure: tests pass the clock, the time zone and the existing bookings.

import { z } from "zod";

import { dayStartIn, toISODate } from "@/lib/dates";

import { BOOKING_DAYS, NOTICE_MINUTES, type PageField } from "./types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

/** The zod schema for one page's answers, from its questions. A blank optional answer is dropped. */
export function answersSchema(fields: readonly PageField[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    const label = f.label.toLowerCase();
    if (f.type === "CHECKBOX") {
      shape[f.key] = f.required
        ? z.literal(true, { error: `Tick ${label}.` })
        : z.boolean().default(false);
      continue;
    }
    const text = z
      .string({ error: `Fill in ${label}.` })
      .trim()
      .max(f.type === "LONG_TEXT" ? 2000 : 200, "That is too long.")
      .transform((v) => (f.type === "EMAIL" ? v.toLowerCase() : v))
      .refine((v) => f.type !== "EMAIL" || v === "" || EMAIL_RE.test(v), {
        message: "Enter an email address like name@company.com.",
      })
      .refine((v) => f.type !== "PHONE" || v === "" || PHONE_RE.test(v), {
        message: "Enter a phone number with its digits.",
      })
      .refine((v) => !f.required || v !== "", { message: `Fill in ${label}.` })
      .transform((v) => (v === "" ? undefined : v));
    shape[f.key] = z.preprocess((v) => (v === undefined || v === null ? "" : v), text);
  }
  return z.object(shape);
}

export type Busy = { hostId: string; startsAt: Date; endsAt: Date };
export type Slot = { startsAt: Date; hostId: string };

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * The open slots for the next `BOOKING_DAYS` days: every `minutes` from the start to the end of
 * the day on the page's weekdays, at least `NOTICE_MINUTES` ahead, where at least one owner is
 * free. Each slot goes to the free owner with the fewest bookings in the window (then list order),
 * so bookings are shared out.
 */
export function openSlots(page: {
  minutes: number;
  ownerIds: readonly string[];
  weekdays: readonly number[];
  startMinute: number;
  endMinute: number;
  busy: readonly Busy[];
  now: Date;
  timeZone: string;
}): Slot[] {
  const load = new Map(page.ownerIds.map((id) => [id, 0]));
  for (const b of page.busy) if (load.has(b.hostId)) load.set(b.hostId, load.get(b.hostId)! + 1);
  const earliest = page.now.getTime() + NOTICE_MINUTES * 60_000;
  const today = toISODate(page.now, { timeZone: page.timeZone });
  const slots: Slot[] = [];
  for (let i = 0; i < BOOKING_DAYS; i++) {
    const day = addDays(today, i);
    if (!page.weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) continue;
    const midnight = dayStartIn(day, page.timeZone).getTime();
    for (let m = page.startMinute; m + page.minutes <= page.endMinute; m += page.minutes) {
      const start = midnight + m * 60_000;
      if (start < earliest) continue;
      const end = start + page.minutes * 60_000;
      const free = page.ownerIds.filter(
        (id) =>
          !page.busy.some(
            (b) => b.hostId === id && b.startsAt.getTime() < end && b.endsAt.getTime() > start,
          ),
      );
      if (!free.length) continue;
      const host = [...free].sort((a, b) => load.get(a)! - load.get(b)!)[0]!;
      slots.push({ startsAt: new Date(start), hostId: host });
    }
  }
  return slots;
}

/** "09:30" from minutes past midnight. */
export function clock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

/** Minutes past midnight from "09:30", or null. */
export function minuteOf(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 24 && min < 60 && h * 60 + min <= 1440 ? h * 60 + min : null;
}

/** The note kept on the lead: every answer that is not one of the lead's own fields. */
export function answersNote(
  title: string,
  fields: readonly PageField[],
  answers: Record<string, unknown>,
  skip: readonly string[],
): string {
  const lines = fields
    .filter((f) => !skip.includes(f.key))
    .flatMap((f) => {
      const v = answers[f.key];
      if (v === undefined || v === null || v === "") return [];
      return [`${f.label}: ${typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}`];
    });
  return [`Sent through "${title}".`, ...lines].join("\n");
}

/**
 * The thank-you a form sends the person by SMS and email, made personal: `{first_name}`, `{name}`,
 * `{company}`, `{form}` and `{business}` are filled in, and a text without a placeholder is
 * opened with "Hi <first name>,". With no thank-you text a short personal one is used.
 */
export function personalThankYou(
  template: string,
  p: { name: string | null; company: string | null; form: string; business: string },
): string {
  const full = (p.name ?? "").trim().replace(/\s+/g, " ");
  const first = full.split(" ")[0] ?? "";
  const base =
    template.trim() ||
    `Thank you for filling in "{form}". The {business} team has your details and will be in touch soon.`;
  const vars: Record<string, string> = {
    first_name: first || "there",
    name: full || "there",
    company: (p.company ?? "").trim() || "your business",
    form: p.form.trim(),
    business: p.business.trim(),
  };
  const hadPlaceholder = /\{(first_name|name)\}/i.test(base);
  const filled = base.replace(
    /\{(first_name|name|company|form|business)\}/gi,
    (_, k: string) => vars[k.toLowerCase()]!,
  );
  return hadPlaceholder || !first ? filled : `Hi ${first}, ${filled}`;
}
