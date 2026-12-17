import { Grade, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  alertEmail,
  batchDue,
  batchTime,
  digestDue,
  digestEmail,
  digestIsEmpty,
  digestRecipients,
  dueBatches,
  localClock,
  planAlert,
  type DigestFacts,
} from "./service";

// E13-48: who is alerted, what goes at once and what waits for the quarter-hour, and when the
// managers' digest is due.
const at = (iso: string) => new Date(iso);
const BASE = "https://crm.test";

describe("planAlert", () => {
  it("alerts the lead's owner", () => {
    expect(
      planAlert({ reason: "NEW", lead: { ownerId: "u1", grade: Grade.SILVER }, actorId: null }),
    ).toEqual({ userId: "u1", urgent: false });
  });

  it("alerts nobody for a lead with no owner", () => {
    expect(
      planAlert({ reason: "NEW", lead: { ownerId: null, grade: Grade.GOLD }, actorId: null }),
    ).toBeNull();
  });

  it("does not alert a person about their own action", () => {
    expect(
      planAlert({ reason: "ASSIGNED", lead: { ownerId: "u1", grade: null }, actorId: "u1" }),
    ).toBeNull();
  });

  it("sends a GOLD lead at once", () => {
    expect(
      planAlert({ reason: "NEW", lead: { ownerId: "u1", grade: Grade.GOLD }, actorId: "u2" }),
    ).toEqual({ userId: "u1", urgent: true });
  });

  it("sends a customer's message at once whatever the grade", () => {
    expect(
      planAlert({ reason: "MESSAGE", lead: { ownerId: "u1", grade: null }, actorId: null }),
    ).toEqual({ userId: "u1", urgent: true });
  });

  it("batches an ungraded or lower lead", () => {
    for (const grade of [null, Grade.SILVER, Grade.BRONZE]) {
      expect(
        planAlert({ reason: "ASSIGNED", lead: { ownerId: "u1", grade }, actorId: "u2" })?.urgent,
      ).toBe(false);
    }
  });
});

describe("batching", () => {
  it("a batch goes at the end of the quarter-hour it was queued in", () => {
    expect(batchTime(at("2026-12-07T09:03:10Z")).toISOString()).toBe("2026-12-07T09:15:00.000Z");
    expect(batchTime(at("2026-12-07T09:15:00Z")).toISOString()).toBe("2026-12-07T09:30:00.000Z");
  });

  it("is due only once that time has come", () => {
    const queued = at("2026-12-07T09:03:00Z");
    expect(batchDue(queued, at("2026-12-07T09:14:59Z"))).toBe(false);
    expect(batchDue(queued, at("2026-12-07T09:15:00Z"))).toBe(true);
  });

  it("groups the due alerts by person, one line per lead with its latest reason", () => {
    const now = at("2026-12-07T09:16:00Z");
    const out = dueBatches(
      [
        {
          id: "a1",
          userId: "u1",
          leadId: "l1",
          reason: "NEW",
          createdAt: at("2026-12-07T09:01:00Z"),
        },
        {
          id: "a2",
          userId: "u1",
          leadId: "l2",
          reason: "NEW",
          createdAt: at("2026-12-07T09:05:00Z"),
        },
        {
          id: "a3",
          userId: "u1",
          leadId: "l1",
          reason: "ASSIGNED",
          createdAt: at("2026-12-07T09:09:00Z"),
        },
        {
          id: "a4",
          userId: "u2",
          leadId: "l3",
          reason: "NEW",
          createdAt: at("2026-12-07T09:10:00Z"),
        },
        // Queued in the current quarter-hour: it waits.
        {
          id: "a5",
          userId: "u1",
          leadId: "l4",
          reason: "NEW",
          createdAt: at("2026-12-07T09:15:30Z"),
        },
      ],
      now,
    );
    expect(out).toHaveLength(2);
    const u1 = out.find((b) => b.userId === "u1");
    expect(u1?.alertIds).toEqual(["a1", "a2", "a3"]);
    expect(u1?.leads).toEqual([
      { leadId: "l1", reason: "ASSIGNED" },
      { leadId: "l2", reason: "NEW" },
    ]);
    expect(out.find((b) => b.userId === "u2")?.leads).toEqual([{ leadId: "l3", reason: "NEW" }]);
  });

  it("has nothing to send when nothing is due", () => {
    expect(
      dueBatches(
        [
          {
            id: "a",
            userId: "u",
            leadId: "l",
            reason: "NEW",
            createdAt: at("2026-12-07T09:01:00Z"),
          },
        ],
        at("2026-12-07T09:02:00Z"),
      ),
    ).toEqual([]);
  });
});

describe("alertEmail", () => {
  const lead = { id: "l1", company: "Kafue Mills", contactName: "Ruth Banda", grade: Grade.GOLD };

  it("names a single gold lead in the subject and links to it", () => {
    const mail = alertEmail(
      {
        firstName: "Chanda",
        organisation: "Luangwa Networks",
        leads: [{ ...lead, reason: "NEW" }],
      },
      BASE,
    );
    expect(mail.subject).toBe("Gold lead: Kafue Mills");
    expect(mail.text).toContain("Hello Chanda,");
    expect(mail.text).toContain("Kafue Mills (Ruth Banda), graded Gold");
    expect(mail.text).toContain(`${BASE}/leads?open=l1`);
    expect(mail.text).toContain("Luangwa Networks");
  });

  it("says a message is a message", () => {
    const mail = alertEmail(
      {
        firstName: "Chanda",
        organisation: "O",
        leads: [{ ...lead, grade: null, reason: "MESSAGE" }],
      },
      BASE,
    );
    expect(mail.subject).toBe("New message from Kafue Mills");
    expect(mail.text).toContain("New message: Kafue Mills");
    expect(mail.text).not.toContain("graded Gold");
  });

  it("lists a batch together under one subject", () => {
    const mail = alertEmail(
      {
        firstName: "Chanda",
        organisation: "O",
        leads: [
          { ...lead, grade: null, reason: "NEW" },
          {
            id: "l2",
            company: "Zambezi Traders",
            contactName: "Zambezi Traders",
            grade: null,
            reason: "ASSIGNED",
          },
        ],
      },
      BASE,
    );
    expect(mail.subject).toBe("2 leads need you");
    expect(mail.text).toContain("New lead: Kafue Mills (Ruth Banda)");
    // A contact named as the company is not repeated.
    expect(mail.text).toContain("Assigned to you: Zambezi Traders\n");
    expect(mail.text).toContain(`${BASE}/leads?open=l2`);
  });

  it("never uses a long dash", () => {
    const mail = alertEmail(
      { firstName: "C", organisation: "O", leads: [{ ...lead, reason: "NEW" }] },
      BASE,
    );
    expect(`${mail.subject}${mail.text}`).not.toContain("—");
  });
});

describe("the digest clock", () => {
  it("reads the day and hour in the organisation's own time zone", () => {
    expect(localClock(at("2026-12-07T22:30:00Z"), "Africa/Lusaka")).toEqual({
      day: "2026-12-08",
      hour: 0,
    });
    expect(localClock(at("2026-12-07T06:00:00Z"), "Africa/Lusaka")).toEqual({
      day: "2026-12-07",
      hour: 8,
    });
  });

  it("is not due before 08:00 local time", () => {
    expect(digestDue(at("2026-12-07T05:59:00Z"), "Africa/Lusaka", null)).toBe(false);
  });

  it("is due from 08:00 local time when none has gone that day", () => {
    expect(digestDue(at("2026-12-07T06:00:00Z"), "Africa/Lusaka", null)).toBe(true);
    expect(digestDue(at("2026-12-07T06:00:00Z"), "Africa/Lusaka", "2026-12-06")).toBe(true);
    // A late tick still sends it.
    expect(digestDue(at("2026-12-07T13:00:00Z"), "Africa/Lusaka", "2026-12-06")).toBe(true);
  });

  it("goes once a day", () => {
    expect(digestDue(at("2026-12-07T06:05:00Z"), "Africa/Lusaka", "2026-12-07")).toBe(false);
  });

  it("follows each organisation's zone", () => {
    // 06:00 UTC is 08:00 in Lusaka and 06:00 in London.
    expect(digestDue(at("2026-12-07T06:00:00Z"), "Europe/London", null)).toBe(false);
    expect(digestDue(at("2026-12-07T08:00:00Z"), "Europe/London", null)).toBe(true);
  });
});

describe("the digest", () => {
  const facts: DigestFacts = {
    suggested: 3,
    overdue: [
      { company: "Kafue Mills", ownerName: "Chanda Phiri", hours: 30 },
      { company: "Zambezi Traders", ownerName: null, hours: 51 },
    ],
    failedSources: ["tenders"],
  };

  it("goes to active managers and admins who have it on", () => {
    const members = [
      { id: "m", role: Role.MANAGER, active: true, leadDigest: true },
      { id: "a", role: Role.ADMIN, active: true, leadDigest: true },
      { id: "off", role: Role.MANAGER, active: true, leadDigest: false },
      { id: "gone", role: Role.ADMIN, active: false, leadDigest: true },
      { id: "rep", role: Role.REP, active: true, leadDigest: true },
      { id: "ro", role: Role.READONLY, active: true, leadDigest: true },
    ];
    expect(digestRecipients(members).map((m) => m.id)).toEqual(["m", "a"]);
  });

  it("is empty only when there is nothing in any of the three", () => {
    expect(digestIsEmpty({ suggested: 0, overdue: [], failedSources: [] })).toBe(true);
    expect(digestIsEmpty({ suggested: 1, overdue: [], failedSources: [] })).toBe(false);
    expect(digestIsEmpty({ suggested: 0, overdue: facts.overdue, failedSources: [] })).toBe(false);
    expect(digestIsEmpty({ suggested: 0, overdue: [], failedSources: ["x"] })).toBe(false);
  });

  it("reports suggested leads, overdue first responses and failed sources", () => {
    const mail = digestEmail({ firstName: "Mwila", organisation: "Luangwa Networks", facts }, BASE);
    expect(mail.subject).toBe("Leads this morning: 3 to review, 2 overdue");
    expect(mail.text).toContain("Good morning Mwila,");
    expect(mail.text).toContain(
      `3 suggested leads are waiting for review: ${BASE}/leads?view=suggested`,
    );
    expect(mail.text).toContain("2 leads have had no first response in 24 hours:");
    expect(mail.text).toContain("- Kafue Mills, Chanda Phiri, waiting 30 hours");
    expect(mail.text).toContain("- Zambezi Traders, no owner, waiting 51 hours");
    expect(mail.text).toContain("1 lead source failed on the last run: tenders.");
  });

  it("says so plainly when a part has nothing, and uses the singular", () => {
    const mail = digestEmail(
      {
        firstName: "Mwila",
        organisation: "O",
        facts: { suggested: 1, overdue: [], failedSources: [] },
      },
      BASE,
    );
    expect(mail.text).toContain("1 suggested lead is waiting for review");
    expect(mail.text).toContain("Every new lead has had its first response.");
    expect(mail.text).toContain("Every lead source ran without a failure.");
  });

  it("lists ten overdue leads and counts the rest", () => {
    const overdue = Array.from({ length: 13 }, (_, i) => ({
      company: `Co ${i}`,
      ownerName: "A",
      hours: 25,
    }));
    const mail = digestEmail(
      { firstName: "M", organisation: "O", facts: { suggested: 0, overdue, failedSources: [] } },
      BASE,
    );
    expect(mail.text).toContain("- Co 9,");
    expect(mail.text).not.toContain("- Co 10,");
    expect(mail.text).toContain("- and 3 more");
    expect(mail.text).toContain("No suggested leads are waiting for review.");
  });
});
