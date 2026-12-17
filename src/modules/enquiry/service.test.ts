import { describe, expect, it } from "vitest";

import {
  AFTERNOON_GONE,
  DEFAULT_OFFICE_HOURS,
  asapSlot,
  callHeading,
  callHint,
  callSlot,
  callTaskNote,
  callTaskTitle,
  callTimeOptions,
  cancelledLine,
  consentText,
  enquiryLeadNote,
  enquiryPhone,
  enquiryTitle,
  enquiryWords,
  hoursText,
  isCallbackNote,
  isCancelledByVisitor,
  nameStandsForCompany,
  nationalPhone,
  NOTE_LINE,
  noteLine,
  officeHoursOf,
  phoneLine,
  replyBy,
  replyHeading,
  replyHint,
  replyWithin,
  requestLine,
  sectionOfGrade,
  setNoteLine,
  slotFromView,
  slotNote,
  slotView,
  whatsappLink,
  withCallChange,
} from "./service";
import type { OfficeHours } from "./types";

// The public enquiry page's rules (page review, option C). Times are Lusaka (UTC+2) unless a
// test says otherwise; 15 Dec 2026 is a Tuesday.
const LUSAKA = "Africa/Lusaka";
const at = (local: string) => new Date(`${local}:00+02:00`);
const NOW = at("2026-12-15T10:40");
const HOURS = DEFAULT_OFFICE_HOURS;
const EVERY_DAY: OfficeHours = { openHour: 8, closeHour: 17, weekends: true };

describe("office hours", () => {
  it("uses the WhatsApp bot's office hours when the organisation set them", () => {
    expect(officeHoursOf({ enabled: true, openHour: 7, closeHour: 16, weekends: true })).toEqual({
      hours: { openHour: 7, closeHour: 16, weekends: true },
      set: true,
    });
  });

  it("falls back to Monday to Friday, 08:00 to 17:00", () => {
    expect(officeHoursOf(null)).toEqual({ hours: HOURS, set: false });
    expect(officeHoursOf({ enabled: false, openHour: 7, closeHour: 16, weekends: true }).set).toBe(
      false,
    );
    expect(officeHoursOf({ enabled: true, openHour: 17, closeHour: 8, weekends: false })).toEqual({
      hours: HOURS,
      set: false,
    });
  });

  it("says the hours in words", () => {
    expect(hoursText(HOURS)).toBe("Monday to Friday, 08:00 to 17:00");
    expect(hoursText({ openHour: 7, closeHour: 16, weekends: true })).toBe(
      "Every day, 07:00 to 16:00",
    );
  });

  it("says the response time as the header does", () => {
    expect(replyWithin(60)).toBe("1 hour");
    expect(replyWithin(120)).toBe("2 hours");
    expect(replyWithin(90)).toBe("90 minutes");
    expect(replyWithin(30)).toBe("30 minutes");
    expect(replyWithin(1440)).toBe("1 day");
    expect(replyWithin(2880)).toBe("2 days");
  });
});

describe("replyBy: the response time counted in opening hours", () => {
  it("is an hour from now during the day", () => {
    expect(replyBy(NOW, 60, HOURS, LUSAKA)).toEqual(at("2026-12-15T11:40"));
  });

  it("promises on the five minutes", () => {
    expect(replyBy(at("2026-12-15T10:42"), 60, HOURS, LUSAKA)).toEqual(at("2026-12-15T11:45"));
  });

  it("carries what is left at closing into the next working morning", () => {
    expect(replyBy(at("2026-12-15T16:30"), 60, HOURS, LUSAKA)).toEqual(at("2026-12-16T08:30"));
    expect(replyBy(at("2026-12-15T10:40"), 600, HOURS, LUSAKA)).toEqual(at("2026-12-16T11:40"));
  });

  it("starts the clock at opening for an enquiry sent at night or at the weekend", () => {
    expect(replyBy(at("2026-12-15T20:00"), 60, HOURS, LUSAKA)).toEqual(at("2026-12-16T09:00"));
    expect(replyBy(at("2026-12-18T16:30"), 60, HOURS, LUSAKA)).toEqual(at("2026-12-21T08:30"));
  });

  it("counts Saturday for an organisation open every day", () => {
    expect(replyBy(at("2026-12-19T10:00"), 60, EVERY_DAY, LUSAKA)).toEqual(at("2026-12-19T11:00"));
  });

  it("gives whole days as working days at the same time, within that day's hours", () => {
    expect(replyBy(NOW, 1440, HOURS, LUSAKA)).toEqual(at("2026-12-16T10:40"));
    expect(replyBy(at("2026-12-18T10:40"), 1440, HOURS, LUSAKA)).toEqual(at("2026-12-21T10:40"));
    expect(replyBy(at("2026-12-15T18:00"), 1440, HOURS, LUSAKA)).toEqual(at("2026-12-16T17:00"));
    expect(replyBy(at("2026-12-15T06:00"), 1440, HOURS, LUSAKA)).toEqual(at("2026-12-16T08:00"));
    expect(replyBy(NOW, 7 * 1440, HOURS, LUSAKA)).toEqual(at("2026-12-24T10:40"));
  });

  it("keeps to the organisation's own time zone", () => {
    const now = new Date("2026-12-15T08:40:00Z");
    expect(replyBy(now, 60, HOURS, "Europe/London")).toEqual(new Date("2026-12-15T09:40:00Z"));
  });

  it("falls back to the plain clock when the hours make no sense", () => {
    expect(replyBy(NOW, 60, { openHour: 17, closeHour: 8, weekends: true }, LUSAKA)).toEqual(
      at("2026-12-15T11:40"),
    );
  });
});

describe("call times", () => {
  it("calls as soon as we can by the response time", () => {
    expect(callSlot("ASAP", NOW, 60, HOURS, LUSAKA)).toEqual({
      when: "ASAP",
      dueAt: at("2026-12-15T11:40"),
      until: null,
    });
    expect(asapSlot(NOW, 60, HOURS, LUSAKA)).toEqual(callSlot("ASAP", NOW, 60, HOURS, LUSAKA));
  });

  it("calls this afternoon from 14:00 to closing", () => {
    expect(callSlot("AFTERNOON", NOW, 60, HOURS, LUSAKA)).toEqual({
      when: "AFTERNOON",
      dueAt: at("2026-12-15T14:00"),
      until: at("2026-12-15T17:00"),
    });
  });

  it("starts an afternoon call half an hour from now once it is past 14:00", () => {
    expect(callSlot("AFTERNOON", at("2026-12-15T15:12"), 60, HOURS, LUSAKA)).toEqual({
      when: "AFTERNOON",
      dueAt: at("2026-12-15T15:45"),
      until: at("2026-12-15T17:00"),
    });
  });

  it("has no afternoon left near closing or on a closed day", () => {
    expect(callSlot("AFTERNOON", at("2026-12-15T16:31"), 60, HOURS, LUSAKA)).toBeNull();
    expect(callSlot("AFTERNOON", at("2026-12-19T10:00"), 60, HOURS, LUSAKA)).toBeNull();
    expect(AFTERNOON_GONE).toMatch(/Pick another time/);
  });

  it("calls the next working morning from opening to noon", () => {
    expect(callSlot("MORNING", NOW, 60, HOURS, LUSAKA)).toEqual({
      when: "MORNING",
      dueAt: at("2026-12-16T08:00"),
      until: at("2026-12-16T12:00"),
    });
    expect(callSlot("MORNING", at("2026-12-18T10:40"), 60, HOURS, LUSAKA)?.dueAt).toEqual(
      at("2026-12-21T08:00"),
    );
  });

  it("keeps the whole day as the morning for an organisation that opens after noon", () => {
    expect(
      callSlot("MORNING", NOW, 60, { openHour: 13, closeHour: 20, weekends: false }, LUSAKA),
    ).toEqual({ when: "MORNING", dueAt: at("2026-12-16T13:00"), until: at("2026-12-16T20:00") });
  });

  it("offers only the times still open", () => {
    expect(callTimeOptions(NOW, HOURS, LUSAKA)).toEqual([
      { value: "ASAP", label: "As soon as you can" },
      { value: "AFTERNOON", label: "This afternoon" },
      { value: "MORNING", label: "Tomorrow morning" },
    ]);
    expect(callTimeOptions(at("2026-12-15T16:45"), HOURS, LUSAKA).map((o) => o.value)).toEqual([
      "ASAP",
      "MORNING",
    ]);
  });

  it("names the day when the next working morning is not tomorrow", () => {
    expect(callTimeOptions(at("2026-12-18T10:40"), HOURS, LUSAKA).at(-1)).toEqual({
      value: "MORNING",
      label: "Monday morning",
    });
    expect(callTimeOptions(at("2026-12-19T10:00"), HOURS, LUSAKA)).toEqual([
      { value: "ASAP", label: "As soon as you can" },
      { value: "MORNING", label: "Monday morning" },
    ]);
  });

  it("sends a slot to the browser and back unchanged", () => {
    const slot = callSlot("AFTERNOON", NOW, 60, HOURS, LUSAKA)!;
    expect(slotView(slot)).toEqual({
      when: "AFTERNOON",
      dueAt: "2026-12-15T12:00:00.000Z",
      until: "2026-12-15T15:00:00.000Z",
    });
    expect(slotFromView(slotView(slot))).toEqual(slot);
    const asap = asapSlot(NOW, 60, HOURS, LUSAKA);
    expect(slotFromView(slotView(asap))).toEqual(asap);
  });
});

describe("what the visitor is told", () => {
  const asap = asapSlot(NOW, 60, HOURS, LUSAKA);
  const afternoon = callSlot("AFTERNOON", NOW, 60, HOURS, LUSAKA)!;
  const morning = callSlot("MORNING", NOW, 60, HOURS, LUSAKA)!;

  it("says when we call under the time chips", () => {
    expect(callHint(asap, NOW, LUSAKA)).toBe("We call by 11:40 today.");
    expect(callHint(afternoon, NOW, LUSAKA)).toBe("We call between 14:00 and 17:00 today.");
    expect(callHint(morning, NOW, LUSAKA)).toBe("We call between 08:00 and 12:00 on Wed 16 Dec.");
  });

  it("says when we call on the confirmation", () => {
    expect(callHeading(asap, NOW, LUSAKA)).toBe("We will call you by 11:40 today");
    expect(callHeading(afternoon, NOW, LUSAKA)).toBe(
      "We will call you between 14:00 and 17:00 today",
    );
    expect(callHeading(morning, NOW, LUSAKA)).toBe(
      "We will call you on Wed 16 Dec, between 08:00 and 12:00",
    );
    const night = at("2026-12-15T20:00");
    expect(callHeading(asapSlot(night, 60, HOURS, LUSAKA), night, LUSAKA)).toBe(
      "We will call you by 09:00 on Wed 16 Dec",
    );
  });

  it("says when we reply by email", () => {
    expect(replyHint(at("2026-12-15T11:40"), NOW, LUSAKA)).toBe("We reply by 11:40 today.");
    expect(replyHeading(at("2026-12-16T08:30"), at("2026-12-15T16:30"), LUSAKA)).toBe(
      "We will reply by 08:30 on Wed 16 Dec",
    );
  });

  it("shows times in the organisation's zone without a zone label", () => {
    const now = new Date("2026-12-15T08:40:00Z");
    const slot = asapSlot(now, 60, HOURS, "Europe/London");
    expect(callHint(slot, now, "Europe/London")).toBe("We call by 09:40 today.");
  });

  it("writes the call time with its date for the records", () => {
    expect(slotNote(asap, LUSAKA)).toBe("by 11:40 on Tue 15 Dec");
    expect(slotNote(afternoon, LUSAKA)).toBe("between 14:00 and 17:00 on Tue 15 Dec");
  });

  it("names the organisation in the tab title", () => {
    expect(enquiryTitle("Luangwa Networks")).toBe("Get in touch with Luangwa Networks");
  });
});

describe("each organisation's words", () => {
  const b2b = enquiryWords({
    pack: "b2b",
    serves: "ORGANISATIONS",
    pipeline: "Pipeline",
    contact: "Contact",
  });
  const school = enquiryWords({
    pack: "school",
    serves: "BOTH",
    pipeline: "Admissions",
    contact: "Parent",
  });
  const church = enquiryWords({
    pack: "church",
    serves: "BOTH",
    pipeline: "Follow-up",
    contact: "Member",
  });

  it("asks a business for its company, never for a work email", () => {
    expect(b2b).toMatchObject({
      title: "Talk to our team",
      company: "Company (optional)",
      consent: "news and offers",
      team: "sales team",
      records: "customer records",
      emailHint: "name@company.co.zm",
      grades: false,
      keeps: "Your name, company, phone number, email and message.",
    });
    expect(JSON.stringify([b2b, school, church])).not.toMatch(/work email/i);
  });

  it("lets a school ask about admissions and the grade, with no company", () => {
    expect(school).toMatchObject({
      title: "Ask about admissions",
      company: null,
      grades: true,
      consent: "news and open day invitations",
      team: "admissions office",
      records: "admissions records",
      ask: "I would like to ask about admissions.",
      nameHint: "e.g. Patrick Chirwa",
      keeps: "Your name, the grade, phone number, email and message.",
    });
    expect(school.sub).toBe(
      "Quickest on WhatsApp. Or leave your number and the admissions office calls you back.",
    );
    expect(school.subNoWhatsApp).not.toMatch(/WhatsApp/);
  });

  it("speaks to a church's visitors without any company words", () => {
    expect(church).toMatchObject({
      title: "Talk to us",
      company: null,
      consent: "news and invitations",
      team: "church office",
      records: "member records",
    });
    // No text a visitor reads mentions a company (the field names do, the words do not).
    expect(Object.values(church).join(" ")).not.toMatch(/compan/i);
  });

  it("follows the organisation's own words and who it serves", () => {
    expect(enquiryWords({ pack: "school", serves: "BOTH", pipeline: "", contact: "" }).title).toBe(
      "Ask about admissions",
    );
    expect(
      enquiryWords({ pack: "church", serves: "BOTH", pipeline: "", contact: "" }).records,
    ).toBe("member records");
    expect(
      enquiryWords({
        pack: "ngo",
        serves: "ORGANISATIONS",
        pipeline: "Funding",
        contact: "Contact",
      }),
    ).toMatchObject({ company: "Organisation (optional)", consent: "news and updates" });
    expect(
      enquiryWords({
        pack: "clinic",
        serves: "PEOPLE",
        pipeline: "Care",
        contact: "Family contact",
      }),
    ).toMatchObject({ company: null, emailHint: "name@zedmail.co.zm" });
    expect(
      enquiryWords({
        pack: "services",
        serves: "ORGANISATIONS",
        pipeline: "Pipeline",
        contact: "Contact",
      }),
    ).toMatchObject({ company: "Company (optional)", team: "team", records: "records" });
  });

  it("lets the visitor's name stand for the company where none is asked for, or people are served", () => {
    // A school asks for no company whoever it serves (here the default): the parent is the lead.
    const schoolOnDefault = enquiryWords({
      pack: "school",
      serves: "ORGANISATIONS",
      pipeline: "",
      contact: "",
    });
    expect(nameStandsForCompany(schoolOnDefault, "ORGANISATIONS")).toBe(true);
    expect(nameStandsForCompany(church, "BOTH")).toBe(true);
    // A business that serves people too: leaving the company empty means writing for themselves.
    expect(nameStandsForCompany(b2b, "BOTH")).toBe(true);
    // One that serves only organisations: the intake guesses the company from the email instead.
    expect(nameStandsForCompany(b2b, "ORGANISATIONS")).toBe(false);
  });

  it("words the consent box with the organisation's name", () => {
    expect(consentText(b2b, "Luangwa Networks")).toBe(
      "Send me news and offers from Luangwa Networks. You can stop them at any time.",
    );
    expect(consentText(school, "Kafue Valley School")).toBe(
      "Send me news and open day invitations from Kafue Valley School. You can stop them at any time.",
    );
  });
});

describe("school grades", () => {
  it("knows the section of each grade", () => {
    expect(sectionOfGrade("Baby class")).toBe("Early years");
    expect(sectionOfGrade("Grade 4")).toBe("Primary");
    expect(sectionOfGrade("Form 1")).toBe("Secondary");
    expect(sectionOfGrade("Grade 9")).toBeNull();
    expect(sectionOfGrade(undefined)).toBeNull();
  });
});

describe("phone numbers and WhatsApp", () => {
  it("takes a Zambian number typed after +260 in any usual form", () => {
    expect(enquiryPhone("97 555 0142")).toBe("+260975550142");
    expect(enquiryPhone("0975550142")).toBe("+260975550142");
    expect(enquiryPhone("+260 97 555 0142")).toBe("+260975550142");
    expect(enquiryPhone("211 555 010")).toBe("+260211555010");
  });

  it("takes another country's number with its code, and refuses the rest", () => {
    expect(enquiryPhone("+44 7700 900123")).toBe("+447700900123");
    expect(enquiryPhone("123456789")).toBeNull();
    expect(enquiryPhone("97 555")).toBeNull();
    expect(enquiryPhone("call me")).toBeNull();
  });

  it("shows a Zambian number after the +260 prefix", () => {
    expect(nationalPhone("+260975550142")).toBe("97 555 0142");
    expect(nationalPhone("+260211555010")).toBe("211 555 010");
    expect(nationalPhone("+447700900123")).toBe("+447700900123");
  });

  it("opens WhatsApp with the message ready", () => {
    expect(whatsappLink("+260 97 555 0100", "Hello Luangwa Networks, can we talk?")).toBe(
      "https://wa.me/260975550100?text=Hello%20Luangwa%20Networks%2C%20can%20we%20talk%3F",
    );
    expect(whatsappLink(null, "Hello")).toBeNull();
    expect(whatsappLink("not a number", "Hello")).toBeNull();
  });
});

describe("the call task and the lead's notes", () => {
  const afternoon = callSlot("AFTERNOON", NOW, 60, HOURS, LUSAKA)!;
  const note = callTaskNote(afternoon, "+260975550142", LUSAKA);

  it("names the task after the person to call", () => {
    expect(callTaskTitle("  Mutale Bwalya ")).toBe("Call back Mutale Bwalya");
    expect(callTaskTitle("M".repeat(200))).toHaveLength(140);
  });

  it("notes when and on what number they asked to be called", () => {
    expect(note).toBe(
      "Call back asked for on the website form: between 14:00 and 17:00 on Tue 15 Dec.\nPhone: +260 97 555 0142",
    );
    expect(isCallbackNote(note)).toBe(true);
    expect(isCallbackNote("Call Ruth about the quote")).toBe(false);
    expect(isCallbackNote(null)).toBe(false);
    expect(noteLine(note, NOTE_LINE.phone)).toBe("+260 97 555 0142");
    expect(noteLine(note, NOTE_LINE.visitor)).toBeNull();
    expect(requestLine(afternoon, LUSAKA)).toBe(note.split("\n")[0]);
    expect(phoneLine("+260975550142")).toBe("Phone: +260 97 555 0142");
  });

  it("adds, replaces and removes the page's own lines and keeps a rep's", () => {
    const withRep = `${note}\nRep: tried at 14:05, no answer`;
    const noted = setNoteLine(withRep, NOTE_LINE.visitor, `${NOTE_LINE.visitor}after 16:00`);
    expect(noted.split("\n")).toEqual([
      note.split("\n")[0],
      "Phone: +260 97 555 0142",
      "Rep: tried at 14:05, no answer",
      "Their note: after 16:00",
    ]);
    const changed = setNoteLine(noted, NOTE_LINE.visitor, `${NOTE_LINE.visitor}after 15:00`);
    expect(noteLine(changed, NOTE_LINE.visitor)).toBe("after 15:00");
    const removed = setNoteLine(changed, NOTE_LINE.visitor, null);
    expect(removed).toBe(withRep);
    expect(setNoteLine(removed, NOTE_LINE.visitor, null)).toBe(withRep);
    expect(setNoteLine(null, NOTE_LINE.phone, "Phone: +260 97 555 0142")).toBe(
      "Phone: +260 97 555 0142",
    );
    expect(
      setNoteLine("x".repeat(990), NOTE_LINE.visitor, `${NOTE_LINE.visitor}more`),
    ).toHaveLength(1000);
  });

  it("tells a call they cancelled from one a rep finished", () => {
    const cancelled = setNoteLine(
      note,
      NOTE_LINE.cancelled,
      cancelledLine(at("2026-12-15T10:52"), LUSAKA),
    );
    expect(cancelled.split("\n").at(-1)).toBe(
      "Cancelled by them on the website form, 15 Dec 2026, 10:52.",
    );
    expect(isCancelledByVisitor(cancelled)).toBe(true);
    expect(isCancelledByVisitor(note)).toBe(false);
  });

  it("changes the call request kept on the lead, and nothing else", () => {
    const intake = {
      form: "enquiry",
      phone: "+260975550142",
      call: { when: "ASAP", status: "REQUESTED" },
    };
    expect(withCallChange(intake, { status: "CANCELLED" })).toEqual({
      form: "enquiry",
      phone: "+260975550142",
      call: { when: "ASAP", status: "CANCELLED" },
    });
    expect(intake.call.status).toBe("REQUESTED");
    expect(withCallChange({ form: "enquiry" }, { status: "CANCELLED" })).toBeNull();
    expect(withCallChange(null, { status: "CANCELLED" })).toBeNull();
    expect(withCallChange([1, 2], { status: "CANCELLED" })).toBeNull();
  });

  it("adds the call time and the grade to the lead's notes", () => {
    expect(enquiryLeadNote({ slot: afternoon, grade: "Form 1", timeZone: LUSAKA })).toBe(
      "Wants a call back between 14:00 and 17:00 on Tue 15 Dec.\nGrade: Form 1.",
    );
    expect(enquiryLeadNote({ slot: null, grade: "Reception", timeZone: LUSAKA })).toBe(
      "Grade: Reception.",
    );
    expect(enquiryLeadNote({ slot: null, grade: null, timeZone: LUSAKA })).toBeNull();
  });
});
