// enquiry module - pure rules for the public enquiry page: office hours, when we reply or call,
// the words each kind of organisation sees, phone numbers, the WhatsApp link and the call task's
// note. No database and no Node-only imports: the page computes its hints with the same functions
// the server uses to book the call. Unit-tested in service.test.ts.

import { formatDateTime, formatTime, formatWeekday } from "@/lib/dates";
import { formatPhone, normalizePhone } from "@/modules/accounts/phone";
import { zonedToUtc } from "@/modules/tasks/service";

import type { CallTime, EnquiryWords, OfficeHours, Slot, SlotView } from "./types";

// ---------- Office hours ----------

/** Monday to Friday, 08:00 to 17:00, when the organisation has not set its own hours. */
export const DEFAULT_OFFICE_HOURS: OfficeHours = { openHour: 8, closeHour: 17, weekends: false };

/**
 * The organisation's hours: the office hours of its WhatsApp bot when it uses them, otherwise
 * the default. `set` says whether they are its own (so the page may show them).
 */
export function officeHoursOf(
  away: { enabled: boolean; openHour: number; closeHour: number; weekends: boolean } | null,
): { hours: OfficeHours; set: boolean } {
  if (away?.enabled && away.openHour < away.closeHour) {
    return {
      hours: { openHour: away.openHour, closeHour: away.closeHour, weekends: away.weekends },
      set: true,
    };
  }
  return { hours: DEFAULT_OFFICE_HOURS, set: false };
}

const hh = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** "Monday to Friday, 08:00 to 17:00". */
export function hoursText(hours: OfficeHours): string {
  const days = hours.weekends ? "Every day" : "Monday to Friday";
  return `${days}, ${hh(hours.openHour)} to ${hh(hours.closeHour)}`;
}

/** "1 hour", "90 minutes", "2 days": the team's response time as the header says it. */
export function replyWithin(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  if (m % DAY === 0) return m === DAY ? "1 day" : `${m / DAY} days`;
  if (m % 60 === 0) return m === 60 ? "1 hour" : `${m / 60} hours`;
  return `${m} minutes`;
}

// ---------- Wall clock in a time zone ----------

const DAY = 24 * 60;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const wallFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar date ("2026-12-15") and minute of the day of an instant in a zone. */
function wallOf(at: Date, timeZone: string): { date: string; minute: number } {
  let f = wallFormats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    wallFormats.set(timeZone, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minute: Number(p.hour) * 60 + Number(p.minute),
  };
}

const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

const nextDate = (date: string) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const isOpenDay = (date: string, hours: OfficeHours) =>
  hours.weekends || (weekdayOf(date) !== 0 && weekdayOf(date) !== 6);

/** The first open day after `date`. */
function nextOpenDate(date: string, hours: OfficeHours): string {
  let d = nextDate(date);
  while (!isOpenDay(d, hours)) d = nextDate(d);
  return d;
}

/** A minute of a calendar day in the zone, as the UTC instant. */
function instantAt(date: string, minute: number, timeZone: string): Date {
  const m = Math.min(minute, DAY - 1);
  const time = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return zonedToUtc(date, time, timeZone);
}

/** Promised times are on the five minutes: "by 11:45", not "by 11:42". */
const ceil5 = (minute: number) => Math.ceil(minute / 5) * 5;

/**
 * The moment `minutes` of opening time after `now`: the clock only runs while the organisation
 * is open, so an enquiry at 16:30 with an hour to answer is due at 08:30 the next working day.
 */
function officeTimeAfter(now: Date, minutes: number, hours: OfficeHours, timeZone: string): Date {
  const open = hours.openHour * 60;
  const close = hours.closeHour * 60;
  let { date, minute } = wallOf(now, timeZone);
  let left = Math.max(0, Math.round(minutes));
  // Seven days of minutes need at most a few weeks of working days.
  for (let day = 0; day < 400; day += 1) {
    if (isOpenDay(date, hours)) {
      const start = Math.max(minute, open);
      if (start < close) {
        if (start + left <= close) return instantAt(date, ceil5(start + left), timeZone);
        left -= close - start;
      }
    }
    date = nextDate(date);
    minute = 0;
  }
  return new Date(now.getTime() + minutes * 60_000);
}

/**
 * When the first reply is due (Lead.slaDueAt): the team's response time counted in opening
 * hours. A response time in whole days is that many working days later at the same time of day,
 * kept within that day's hours.
 */
export function replyBy(now: Date, minutes: number, hours: OfficeHours, timeZone: string): Date {
  if (minutes >= DAY && minutes % DAY === 0) {
    const wall = wallOf(now, timeZone);
    const minute = wall.minute;
    let date = wall.date;
    for (let n = minutes / DAY; n > 0;) {
      date = nextDate(date);
      if (isOpenDay(date, hours)) n -= 1;
    }
    const at = Math.min(Math.max(minute, hours.openHour * 60), hours.closeHour * 60);
    return instantAt(date, ceil5(at), timeZone);
  }
  return officeTimeAfter(now, minutes, hours, timeZone);
}

// ---------- Call times ----------

/** An afternoon call starts at 14:00, or half an hour from now when that is later. */
const AFTERNOON_FROM = 14 * 60;
const AFTERNOON_NOTICE = 30;
/** Shorter than this is no window to offer. */
const MIN_WINDOW = 30;
const NOON = 12 * 60;

/** "As soon as you can": by the time the team's response time gives. */
export function asapSlot(now: Date, minutes: number, hours: OfficeHours, timeZone: string): Slot {
  return { when: "ASAP", dueAt: replyBy(now, minutes, hours, timeZone), until: null };
}

/** "This afternoon", from 14:00 to closing today; null when today is closed or nearly over. */
function afternoonSlot(now: Date, hours: OfficeHours, timeZone: string): Slot | null {
  const { date, minute } = wallOf(now, timeZone);
  if (!isOpenDay(date, hours)) return null;
  const close = hours.closeHour * 60;
  const from = ceil5(Math.max(AFTERNOON_FROM, hours.openHour * 60, minute + AFTERNOON_NOTICE));
  if (close - from < MIN_WINDOW) return null;
  return {
    when: "AFTERNOON",
    dueAt: instantAt(date, from, timeZone),
    until: instantAt(date, close, timeZone),
  };
}

/** "Tomorrow morning": opening to noon on the next working day. */
function morningSlot(now: Date, hours: OfficeHours, timeZone: string): Slot {
  const date = nextOpenDate(wallOf(now, timeZone).date, hours);
  const open = hours.openHour * 60;
  const close = hours.closeHour * 60;
  const end = Math.min(NOON, close) > open ? Math.min(NOON, close) : close;
  return {
    when: "MORNING",
    dueAt: instantAt(date, open, timeZone),
    until: instantAt(date, end, timeZone),
  };
}

/** When we call for the time they picked; null when that time is no longer on offer. */
export function callSlot(
  when: CallTime,
  now: Date,
  minutes: number,
  hours: OfficeHours,
  timeZone: string,
): Slot | null {
  if (when === "AFTERNOON") return afternoonSlot(now, hours, timeZone);
  if (when === "MORNING") return morningSlot(now, hours, timeZone);
  return asapSlot(now, minutes, hours, timeZone);
}

/** The choices under "When suits you?" right now. */
export function callTimeOptions(
  now: Date,
  hours: OfficeHours,
  timeZone: string,
): { value: CallTime; label: string }[] {
  const today = wallOf(now, timeZone).date;
  const next = nextOpenDate(today, hours);
  return [
    { value: "ASAP", label: "As soon as you can" },
    ...(afternoonSlot(now, hours, timeZone)
      ? [{ value: "AFTERNOON" as const, label: "This afternoon" }]
      : []),
    {
      value: "MORNING",
      label: next === nextDate(today) ? "Tomorrow morning" : `${WEEKDAYS[weekdayOf(next)]} morning`,
    },
  ];
}

/** Said when "This afternoon" was picked but the afternoon has gone by the time they send. */
export const AFTERNOON_GONE = "We can no longer call this afternoon. Pick another time.";

export function slotView(slot: Slot): SlotView {
  return {
    when: slot.when,
    dueAt: slot.dueAt.toISOString(),
    until: slot.until?.toISOString() ?? null,
  };
}

export function slotFromView(view: SlotView): Slot {
  return {
    when: view.when,
    dueAt: new Date(view.dueAt),
    until: view.until ? new Date(view.until) : null,
  };
}

// ---------- What the visitor is told ----------

const timeIn = (at: Date, timeZone: string) => formatTime(at, { timeZone, homeZone: timeZone });

/** "today", or "on Wed 16 Dec". */
function dayOf(at: Date, now: Date, timeZone: string): string {
  return wallOf(at, timeZone).date === wallOf(now, timeZone).date
    ? "today"
    : `on ${formatWeekday(at, { timeZone })}`;
}

/** "by 11:40" or "between 14:00 and 17:00". */
function rangeOf(slot: Slot, timeZone: string): string {
  return slot.until
    ? `between ${timeIn(slot.dueAt, timeZone)} and ${timeIn(slot.until, timeZone)}`
    : `by ${timeIn(slot.dueAt, timeZone)}`;
}

/** Under the time chips: "We call by 11:40 today." */
export function callHint(slot: Slot, now: Date, timeZone: string): string {
  return `We call ${rangeOf(slot, timeZone)} ${dayOf(slot.dueAt, now, timeZone)}.`;
}

/** The confirmation: "We will call you between 14:00 and 17:00 today". */
export function callHeading(slot: Slot, now: Date, timeZone: string): string {
  const day = dayOf(slot.dueAt, now, timeZone);
  const range = rangeOf(slot, timeZone);
  return slot.until && day !== "today"
    ? `We will call you ${day}, ${range}`
    : `We will call you ${range} ${day}`;
}

/** Under the email form: "We reply by 11:40 today." */
export function replyHint(at: Date, now: Date, timeZone: string): string {
  return `We reply by ${timeIn(at, timeZone)} ${dayOf(at, now, timeZone)}.`;
}

/** The email confirmation: "We will reply by 11:40 today". */
export function replyHeading(at: Date, now: Date, timeZone: string): string {
  return `We will reply by ${timeIn(at, timeZone)} ${dayOf(at, now, timeZone)}`;
}

/** For the records, where "today" means nothing later: "between 14:00 and 17:00 on Tue 15 Dec". */
export function slotNote(slot: Slot, timeZone: string): string {
  return `${rangeOf(slot, timeZone)} on ${formatWeekday(slot.dueAt, { timeZone })}`;
}

/** The tab title names the organisation (hub bug 17). */
export function enquiryTitle(name: string): string {
  return `Get in touch with ${name}`;
}

// ---------- Each organisation's words ----------

const lower = (s: string) => s.trim().toLowerCase();

const CONSENT: Readonly<Record<string, string>> = {
  school: "news and open day invitations",
  church: "news and invitations",
  ngo: "news and updates",
  clinic: "news and updates",
  custom: "news and updates",
};

/** Packs whose visitors write for an organisation that is not a company. */
const ORGANISATION_LABEL = new Set(["ngo", "custom"]);

/**
 * The words for an organisation's page, from its industry pack, who it serves and its own nouns.
 * A school asks about its admissions and the grade, a church has no company field, and nobody is
 * asked for a "work email".
 */
export function enquiryWords(input: {
  pack: string;
  serves: string;
  /** The organisation's word for its pipeline ("Admissions") and its contacts ("Member"). */
  pipeline: string;
  contact: string;
}): EnquiryWords {
  const { pack, serves } = input;
  const school = pack === "school";
  const church = pack === "church";
  const company =
    school || church || serves === "PEOPLE"
      ? null
      : ORGANISATION_LABEL.has(pack)
        ? "Organisation (optional)"
        : "Company (optional)";
  const words: EnquiryWords = {
    title: "Talk to our team",
    sub: "Quickest on WhatsApp. Or leave your number and we call you back.",
    subNoWhatsApp: "Leave your number and we call you back, or send us a message.",
    consent: CONSENT[pack] ?? "news and offers",
    team: "team",
    records: "records",
    ask: "I would like to talk to your team.",
    nameHint: "e.g. Mutale Bwalya",
    emailHint: serves === "ORGANISATIONS" ? "name@company.co.zm" : "name@zedmail.co.zm",
    company,
    companyHint: ORGANISATION_LABEL.has(pack)
      ? "e.g. Kafue Community Trust"
      : "e.g. Chongwe Cold Chain",
    grades: school,
    messageHint: "e.g. what you need and where",
    noteHint: "e.g. please call after 16:00",
    keeps: "",
  };
  if (pack === "b2b") {
    words.team = "sales team";
    words.records = "customer records";
    words.noteHint = "e.g. ask for Mutale, the office line is busy in the mornings";
  }
  if (school) {
    const p = lower(input.pipeline) || "admissions";
    words.title = `Ask about ${p}`;
    words.sub = `Quickest on WhatsApp. Or leave your number and the ${p} office calls you back.`;
    words.subNoWhatsApp = `Leave your number and the ${p} office calls you back, or send us a message.`;
    words.team = `${p} office`;
    words.records = `${p} records`;
    words.ask = `I would like to ask about ${p}.`;
    words.nameHint = "e.g. Patrick Chirwa";
    words.messageHint = "e.g. transport, boarding or fees";
    words.noteHint = "e.g. please call after 16:00, I am at work until then";
  }
  if (church) {
    words.title = "Talk to us";
    words.team = "church office";
    words.records = `${lower(input.contact) || "member"} records`;
    words.ask = "I would like to talk to someone.";
    words.messageHint = "e.g. a visit, prayer or a question";
  }
  words.keeps = `Your name${company ? ", company" : ""}${school ? ", the grade" : ""}, phone number, email and message.`;
  return words;
}

/** The tick box: "Send me news and offers from Luangwa Networks. You can stop them at any time." */
export function consentText(words: EnquiryWords, name: string): string {
  return `Send me ${words.consent} from ${name}. You can stop them at any time.`;
}

/**
 * Whether a visitor who names no company writes for themselves, so their name stands for the
 * company on the lead: where the page asks for none (a school or a church, whoever it serves, or
 * an organisation that serves people) and where the organisation serves people as well. Elsewhere
 * the intake guesses the company from the email, as for any website lead.
 */
export function nameStandsForCompany(
  words: Pick<EnquiryWords, "company">,
  serves: string,
): boolean {
  return words.company === null || serves !== "ORGANISATIONS";
}

// ---------- School grades ----------

/** A school's grades by section; the section names are the school pack's sections. */
export const SCHOOL_GRADES: readonly { section: string; grades: readonly string[] }[] = [
  { section: "Early years", grades: ["Baby class", "Reception"] },
  {
    section: "Primary",
    grades: ["Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6", "Grade 7"],
  },
  { section: "Secondary", grades: ["Form 1", "Form 2", "Form 3", "Form 4", "Form 5"] },
];

/** The section a grade belongs to ("Form 1" is Secondary); null for anything else. */
export function sectionOfGrade(grade: string | null | undefined): string | null {
  if (!grade) return null;
  return SCHOOL_GRADES.find((s) => s.grades.includes(grade))?.section ?? null;
}

// ---------- Phone numbers and WhatsApp ----------

/**
 * A number the visitor typed after the +260 prefix, as E.164; null when it cannot be one. A
 * Zambian number has nine digits starting 2, 7 or 9; another country's needs its + code.
 */
export function enquiryPhone(raw: string): string | null {
  const e164 = normalizePhone(raw);
  if (!e164) return null;
  if (e164.startsWith("+260") && !/^\+260[279]\d{8}$/.test(e164)) return null;
  return e164;
}

/** What the field shows after the +260 prefix: "97 555 0142"; another country's stays whole. */
export function nationalPhone(e164: string): string {
  const m = /^\+260(\d{9})$/.exec(e164);
  if (!m) return e164;
  const d = m[1]!;
  return d.startsWith("2")
    ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`
    : `${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
}

/** A wa.me link that opens a chat with the number and the message ready to send. */
export function whatsappLink(number: string | null, text: string): string | null {
  const e164 = number ? normalizePhone(number) : null;
  if (!e164) return null;
  return `https://wa.me/${e164.slice(1)}?text=${encodeURIComponent(text)}`;
}

// ---------- The call task and the lead's notes ----------

/** Lines of the call task's note that the page writes and changes; a rep's own lines stay. */
export const NOTE_LINE = {
  request: "Call back asked for on the website form",
  phone: "Phone: ",
  visitor: "Their note: ",
  cancelled: "Cancelled by them on the website form",
} as const;

/** A task's note is at most 1,000 characters (tasks module). */
const TASK_NOTE_MAX = 1000;

export function callTaskTitle(name: string): string {
  return `Call back ${name.trim()}`.slice(0, 140);
}

export function requestLine(slot: Slot, timeZone: string): string {
  return `${NOTE_LINE.request}: ${slotNote(slot, timeZone)}.`;
}

export function phoneLine(phone: string): string {
  return `${NOTE_LINE.phone}${formatPhone(phone)}`;
}

export function cancelledLine(at: Date, timeZone: string): string {
  return `${NOTE_LINE.cancelled}, ${formatDateTime(at, { timeZone, homeZone: timeZone })}.`;
}

/** The new call task's note: when they asked to be called, and on what number. */
export function callTaskNote(slot: Slot, phone: string, timeZone: string): string {
  return `${requestLine(slot, timeZone)}\n${phoneLine(phone)}`;
}

/** Puts `line` in place of the note's line that starts with `prefix`, or adds it; null removes it. */
export function setNoteLine(note: string | null, prefix: string, line: string | null): string {
  const lines = (note ?? "").split("\n").filter((l, i, all) => l !== "" || i < all.length - 1);
  const at = lines.findIndex((l) => l.startsWith(prefix));
  if (line === null) {
    if (at >= 0) lines.splice(at, 1);
  } else if (at >= 0) {
    lines[at] = line;
  } else {
    lines.push(line);
  }
  return lines.join("\n").slice(0, TASK_NOTE_MAX);
}

/** The text after `prefix` on the note's line that starts with it, or null. */
export function noteLine(note: string | null, prefix: string): string | null {
  const line = (note ?? "").split("\n").find((l) => l.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length).trim();
}

/** A task the page made: its note starts with the request line. */
export function isCallbackNote(note: string | null): boolean {
  return (note ?? "").startsWith(NOTE_LINE.request);
}

/** The visitor cancelled it from the page (a task a rep finished has no such line). */
export function isCancelledByVisitor(note: string | null): boolean {
  return noteLine(note, NOTE_LINE.cancelled) !== null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The lead's intake with its call request changed; null when the lead did not come from one. */
export function withCallChange(
  intake: unknown,
  change: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!isRecord(intake) || !isRecord(intake.call)) return null;
  return { ...intake, call: { ...intake.call, ...change } };
}

/** What a request adds to the lead's notes, besides their message: the call time, the grade. */
export function enquiryLeadNote(input: {
  slot: Slot | null;
  grade: string | null | undefined;
  timeZone: string;
}): string | null {
  const lines = [
    input.slot ? `Wants a call back ${slotNote(input.slot, input.timeZone)}.` : null,
    input.grade ? `Grade: ${input.grade}.` : null,
  ].filter((l): l is string => l !== null);
  return lines.length ? lines.join("\n") : null;
}
