import { describe, expect, it } from "vitest";

import { accountForEvent, eventValues, icsDate, parseIcs } from "./calendar";

const ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:e1@google.com",
  "DTSTART:20261204T080000Z",
  "DTEND:20261204T090000Z",
  "SUMMARY:SD-WAN x 6 demo with Kafue Agro",
  "DESCRIPTION:Walk through the portal\\, then pricing.\\nBring the router.",
  "LOCATION:Kabwe depot",
  "ORGANIZER;CN=Natasha:mailto:natasha@luangwanet.co.zm",
  "ATTENDEE;CN=Mutale Banda;ROLE=REQ-PARTICIPANT:mailto:M.Banda@kafueagro.co.zm",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:e2",
  "DTSTART;TZID=Africa/Lusaka:20261203T140000",
  "SUMMARY:Coffee with Copperbelt Mining",
  "ATTENDEE:mailto:ops@cbmining.co",
  " m",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:e3",
  "DTSTART;VALUE=DATE:20261202",
  "SUMMARY:Cancelled call",
  "STATUS:CANCELLED",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const accounts = [
  {
    id: "a1",
    name: "Kafue Agro Ltd",
    website: "https://kafueagro.co.zm",
    contacts: [{ id: "c1", name: "Mutale Banda", email: "m.banda@kafueagro.co.zm" }],
    opportunities: [{ id: "o1", name: "SD-WAN x 6" }],
  },
  { id: "a2", name: "Copperbelt Mining", website: "cbmining.com", contacts: [], opportunities: [] },
];

describe("parseIcs", () => {
  it("reads events, unfolds lines, unescapes text and keeps emails", () => {
    const [a, b, c] = parseIcs(ICS);
    expect(a).toMatchObject({
      uid: "e1@google.com",
      summary: "SD-WAN x 6 demo with Kafue Agro",
      description: "Walk through the portal, then pricing.\nBring the router.",
      location: "Kabwe depot",
      emails: ["natasha@luangwanet.co.zm", "m.banda@kafueagro.co.zm"],
      cancelled: false,
    });
    expect(a!.start.toISOString()).toBe("2026-12-04T08:00:00.000Z");
    expect(b!.emails).toEqual(["ops@cbmining.com"]);
    expect(b!.start.toISOString()).toBe("2026-12-03T12:00:00.000Z");
    expect(c!.cancelled).toBe(true);
  });

  it("reads all-day and invalid dates", () => {
    expect(icsDate("20261202")!.toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(icsDate("tomorrow")).toBeNull();
  });
});

describe("accountForEvent and eventValues", () => {
  it("matches by an attendee who is a contact, and fills the form", () => {
    const e = parseIcs(ICS)[0]!;
    const m = accountForEvent(e, accounts)!;
    expect(m).toMatchObject({ account: { id: "a1" }, contactId: "c1" });
    expect(eventValues(e, m)).toMatchObject({
      type: "DEMO",
      accountId: "a1",
      contactId: "c1",
      opportunityId: "o1",
      date: "2026-12-04",
      title: "SD-WAN x 6 demo with Kafue Agro",
    });
  });

  it("matches by the account's name when no attendee is known, as a meeting", () => {
    const e = parseIcs(ICS)[1]!;
    const m = accountForEvent(e, accounts)!;
    expect(m.account.id).toBe("a2");
    expect(eventValues(e, m).type).toBe("MEETING");
  });

  it("finds no account for an internal event", () => {
    const e = {
      ...parseIcs(ICS)[0]!,
      summary: "Team standup",
      description: "",
      location: "",
      emails: ["x@luangwanet.co.zm"],
    };
    expect(accountForEvent(e, accounts)).toBeNull();
  });
});
