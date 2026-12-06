import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createPerson } from "@/modules/accounts/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  checkInPerson,
  createEvent,
  linkWalkIn,
  registerPerson,
  removeAttendee,
  selfCheckIn,
} from "./mutations";
import { getEvent, lapsedPeople, listEvents, searchPeople } from "./queries";

// E21-13: events and attendance. Staff check-in, the self check-in link, engagement, isolation.
const TAG = `ev${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
let ruth = "";
let ruthAccount = "";
let john = "";
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const START = "2027-03-07T09:00";
const AT_START = new Date("2027-03-07T07:00:00Z"); // 09:00 in Lusaka (UTC+2)

async function contactOf(accountId: string) {
  return (await org.db.contact.findFirstOrThrow({ where: { accountId }, select: { id: true } })).id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  otherRep = await other.user("rep", "REP", `${TAG}-b`);
  ruthAccount = (
    await createPerson(rep, {
      firstName: "Ruth",
      lastName: "Mwansa",
      phone: "0977 123 456",
      sector: "RETAIL",
    })
  ).id;
  ruth = await contactOf(ruthAccount);
  john = await contactOf(
    (await createPerson(rep, { firstName: "John", lastName: "Banda", sector: "RETAIL" })).id,
  );
}, 60_000);

afterAll(async () => {
  await org.remove();
  await other.remove();
}, 60_000);

describe("events (E21-13)", () => {
  let eventId = "";

  it("creates an event in the organisation's time zone, audited", async () => {
    eventId = (
      await createEvent(rep, {
        title: "Sunday service",
        kind: "Service",
        startsAt: START,
        capacity: "2",
      })
    ).id;
    const e = await org.db.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(e.startsAt.toISOString()).toBe(AT_START.toISOString());
    expect(e.checkInToken.length).toBeGreaterThanOrEqual(30);
    const audit = await db.auditLog.findFirst({
      where: { organisationId: org.id, entity: "Event" },
    });
    expect(audit?.action).toBe("CREATE");
  });

  it("refuses an event without a title or ending before it starts", async () => {
    const err = await caught(
      createEvent(rep, { title: "", kind: "Service", startsAt: START, endsAt: "2027-03-07T08:00" }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(Object.keys(err.fields ?? {})).toEqual(expect.arrayContaining(["title", "endsAt"]));
  });

  it("registers people up to capacity", async () => {
    await registerPerson(rep, eventId, ruth);
    await registerPerson(rep, eventId, ruth); // twice is once
    await registerPerson(rep, eventId, john);
    const third = (
      await createPerson(rep, { firstName: "Ann", lastName: "Phiri", sector: "RETAIL" })
    ).id;
    expect((await caught(registerPerson(rep, eventId, await contactOf(third)))).code).toBe(
      "CONFLICT",
    );
    const e = await getEvent(rep, eventId);
    expect(e?.summary).toMatchObject({ registered: 2, attended: 0, left: 0 });
  });

  it("checks someone in by tapping, once, and logs it as engagement", async () => {
    await checkInPerson(rep, eventId, ruth, AT_START);
    await checkInPerson(rep, eventId, ruth, AT_START);
    const e = await getEvent(rep, eventId);
    expect(e?.summary).toMatchObject({ registered: 2, attended: 1, rate: 50 });
    const logged = await org.db.engagementEvent.findMany({
      where: { contactId: ruth, type: "EVENT" },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ accountId: ruthAccount, title: "Attended Sunday service" });
  });

  it("finds people to tap in by name, leaving out those already on the list", async () => {
    const found = await searchPeople(rep, eventId, "ann");
    expect(found.map((p) => p.name)).toEqual(["Ann Phiri"]);
    expect(await searchPeople(rep, eventId, "ruth")).toEqual([]);
  });

  it("self check-in matches by phone, and keeps a stranger as a walk-in", async () => {
    const { checkInToken } = await org.db.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(
      await selfCheckIn(checkInToken, { name: "R Mwansa", phone: "+260977123456" }, AT_START),
    ).toEqual({
      name: "Ruth Mwansa",
      matched: true,
      already: true,
    });
    expect(await selfCheckIn(checkInToken, { name: "John Banda" }, AT_START)).toMatchObject({
      matched: true,
      already: false,
    });
    expect(
      await selfCheckIn(checkInToken, { name: "Visitor Zulu", phone: "0966000000" }, AT_START),
    ).toEqual({
      name: "Visitor Zulu",
      matched: false,
      already: false,
    });
    const e = await getEvent(rep, eventId);
    expect(e?.summary.attended).toBe(3);
    const walkIn = e!.attendees.find((a) => a.name === "Visitor Zulu")!;
    expect(walkIn.contactId).toBeNull();

    // Staff link the walk-in to a person; the visit is logged on them.
    const ann = (await searchPeople(rep, eventId, "ann"))[0]!.id;
    await linkWalkIn(rep, walkIn.id, ann);
    expect(await org.db.engagementEvent.count({ where: { contactId: ann, type: "EVENT" } })).toBe(
      1,
    );
  });

  it("refuses self check-in outside its window and with a bad link", async () => {
    const { checkInToken } = await org.db.event.findUniqueOrThrow({ where: { id: eventId } });
    const early = new Date(AT_START.getTime() - 3 * 60 * 60 * 1000);
    expect((await caught(selfCheckIn(checkInToken, { name: "Ruth Mwansa" }, early))).code).toBe(
      "VALIDATION",
    );
    expect((await caught(selfCheckIn("x".repeat(32), { name: "Ruth" }, AT_START))).code).toBe(
      "NOT_FOUND",
    );
  });

  it("removing someone takes their engagement entry with them", async () => {
    const e = await getEvent(rep, eventId);
    const row = e!.attendees.find((a) => a.contactId === ruth)!;
    await removeAttendee(rep, row.id);
    expect(await org.db.engagementEvent.count({ where: { contactId: ruth, type: "EVENT" } })).toBe(
      0,
    );
  });

  it("lists upcoming and past events", async () => {
    const upcoming = await listEvents(rep, "upcoming", new Date("2027-03-01T00:00:00Z"));
    expect(upcoming.map((e) => e.id)).toContain(eventId);
    const past = await listEvents(rep, "past", new Date("2027-04-01T00:00:00Z"));
    expect(past.map((e) => e.id)).toContain(eventId);
  });

  it("finds regulars who stopped coming", async () => {
    // Four more weekly services: Ruth comes to the first two, then stops.
    const ids: string[] = [];
    for (const day of ["2027-03-14", "2027-03-21", "2027-03-28", "2027-04-04"]) {
      ids.push(
        (
          await createEvent(rep, {
            title: `Service ${day}`,
            kind: "Service",
            startsAt: `${day}T09:00`,
          })
        ).id,
      );
    }
    await checkInPerson(rep, ids[0]!, ruth);
    await checkInPerson(rep, ids[1]!, ruth);
    await checkInPerson(rep, ids[2]!, john);
    await checkInPerson(rep, ids[3]!, john);
    const lapsed = await lapsedPeople(org.id, new Date("2027-04-10T00:00:00Z"));
    expect(lapsed.map((l) => l.name)).toContain("Ruth Mwansa");
    expect(lapsed.map((l) => l.name)).not.toContain("John Banda");
  });
});

describe("events isolation (ADR-005)", () => {
  it("never shows or changes one organisation's events from another", async () => {
    const mine = await listEvents(rep, "upcoming", new Date("2027-01-01T00:00:00Z"));
    expect(mine.length).toBeGreaterThan(0);
    expect(await listEvents(otherRep, "upcoming", new Date("2027-01-01T00:00:00Z"))).toEqual([]);
    const id = mine[0]!.id;
    expect(await getEvent(otherRep, id)).toBeNull();
    expect((await caught(checkInPerson(otherRep, id, ruth))).code).toBe("NOT_FOUND");
    expect(await searchPeople(otherRep, id, "ruth")).toEqual([]);
  });
});
