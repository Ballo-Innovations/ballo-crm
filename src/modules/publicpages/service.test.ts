import { describe, expect, it } from "vitest";

import {
  answersNote,
  answersSchema,
  clock,
  minuteOf,
  openSlots,
  personalThankYou,
} from "./service";
import { DEFAULT_FIELDS, savePageSchema } from "./types";

// E21-12: public forms and booking pages.
describe("answers (E21-12)", () => {
  const schema = answersSchema([
    ...DEFAULT_FIELDS,
    { key: "terms", label: "The terms", type: "CHECKBOX", required: true },
  ]);

  it("accepts a filled form, tidies the email and drops blank optional answers", () => {
    const r = schema.parse({ name: " Ada ", email: "Ada@X.ZM", phone: "", terms: true });
    expect(r).toEqual({
      name: "Ada",
      email: "ada@x.zm",
      phone: undefined,
      message: undefined,
      terms: true,
    });
  });

  it("says what is missing or wrong, per question", () => {
    const r = schema.safeParse({ name: "", email: "nope", phone: "abc", terms: false });
    expect(r.success).toBe(false);
    const msgs = Object.fromEntries(r.error!.issues.map((i) => [i.path[0], i.message]));
    expect(msgs).toEqual({
      name: "Fill in your name.",
      email: "Enter an email address like name@company.com.",
      phone: "Enter a phone number with its digits.",
      terms: "Tick the terms.",
    });
  });

  it("keeps the other answers as a note", () => {
    expect(
      answersNote(
        "Trial",
        [...DEFAULT_FIELDS, { key: "kit", label: "Own kit", type: "CHECKBOX", required: false }],
        { name: "A", message: "Hi", kit: false },
        ["name", "email", "phone"],
      ),
    ).toBe('Sent through "Trial".\nAnything we should know?: Hi\nOwn kit: No');
  });
});

describe("page settings (E21-12)", () => {
  const base = {
    kind: "FORM",
    slug: "Trial-Day",
    title: "Trial",
    fields: DEFAULT_FIELDS,
    thankYou: "Thanks",
  };
  it("accepts a form and lower-cases the slug", () => {
    expect(savePageSchema.parse(base).slug).toBe("trial-day");
  });
  it("needs a name question, a way to reply and unique keys", () => {
    const r = savePageSchema.safeParse({ ...base, fields: [DEFAULT_FIELDS[3], DEFAULT_FIELDS[3]] });
    expect(r.error!.issues.map((i) => i.message)).toEqual([
      "Each question needs its own key.",
      'Keep the "name" question.',
      'Ask for an "email" or a "phone" so you can reply.',
    ]);
  });
  it("a booking page needs a length, owners, days and hours", () => {
    const r = savePageSchema.safeParse({
      ...base,
      kind: "BOOKING",
      startMinute: 600,
      endMinute: 540,
    });
    expect(r.error!.issues.map((i) => i.path[0])).toEqual([
      "minutes",
      "ownerIds",
      "weekdays",
      "endMinute",
    ]);
  });
});

describe("open slots (E21-12)", () => {
  // Monday 7 December 2026, 08:00 in Lusaka (06:00Z).
  const now = new Date("2026-12-07T06:00:00Z");
  const page = {
    minutes: 60,
    ownerIds: ["u1", "u2"],
    weekdays: [1, 2],
    startMinute: 8 * 60,
    endMinute: 11 * 60,
    busy: [],
    now,
    timeZone: "Africa/Lusaka",
  };

  it("offers each hour on the chosen weekdays, an hour's notice ahead, in the zone", () => {
    const slots = openSlots(page);
    expect(slots.slice(0, 3).map((s) => s.startsAt.toISOString())).toEqual([
      "2026-12-07T07:00:00.000Z",
      "2026-12-07T08:00:00.000Z",
      "2026-12-08T06:00:00.000Z",
    ]);
    // Two weeks: Mon and Tue each week, 3 slots a day, less the 08:00 today.
    expect(slots).toHaveLength(11);
  });

  it("skips a time when every owner is busy, and shares slots to the least booked owner", () => {
    const busy = [
      {
        hostId: "u1",
        startsAt: new Date("2026-12-07T07:00:00Z"),
        endsAt: new Date("2026-12-07T08:00:00Z"),
      },
      {
        hostId: "u2",
        startsAt: new Date("2026-12-07T07:30:00Z"),
        endsAt: new Date("2026-12-07T08:30:00Z"),
      },
      {
        hostId: "u1",
        startsAt: new Date("2026-12-21T07:00:00Z"),
        endsAt: new Date("2026-12-21T08:00:00Z"),
      },
    ];
    const slots = openSlots({ ...page, busy });
    expect(slots[0]).toEqual({ startsAt: new Date("2026-12-07T08:00:00Z"), hostId: "u1" });
    expect(openSlots({ ...page, busy: busy.slice(0, 1) })[0]).toEqual({
      startsAt: new Date("2026-12-07T07:00:00Z"),
      hostId: "u2",
    });
  });

  it("reads and writes clock times", () => {
    expect(clock(570)).toBe("09:30");
    expect(minuteOf("9:30")).toBe(570);
    expect(minuteOf("25:00")).toBeNull();
    expect(minuteOf("noon")).toBeNull();
  });
});

describe("personalThankYou", () => {
  const p = {
    name: "Mutale  Phiri",
    company: "Kafue Foods",
    form: "Expo sign-up",
    business: "Luangwa Networks",
  };
  it("greets by first name when the text has no placeholder", () => {
    expect(personalThankYou("Thanks, we'll call you.", p)).toBe(
      "Hi Mutale, Thanks, we'll call you.",
    );
  });
  it("fills placeholders and does not greet twice", () => {
    expect(personalThankYou("Hello {first_name} from {company}! ({form}, {business})", p)).toBe(
      "Hello Mutale from Kafue Foods! (Expo sign-up, Luangwa Networks)",
    );
  });
  it("writes a personal message when the form has none", () => {
    expect(personalThankYou("  ", p)).toBe(
      'Hi Mutale, Thank you for filling in "Expo sign-up". The Luangwa Networks team has your details and will be in touch soon.',
    );
  });
  it("copes without a name", () => {
    expect(personalThankYou("Hi {first_name}!", { ...p, name: null })).toBe("Hi there!");
    expect(personalThankYou("Thanks.", { ...p, name: "" })).toBe("Thanks.");
  });
});
