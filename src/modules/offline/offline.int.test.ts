import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { syncOffline } from "./mutations";
import { getOfflineSnapshot } from "./queries";
import type { SyncResult } from "./types";

// E21-19 against a real database: the offline copy holds today's tasks, the briefing, the
// records opened lately and the next events' lists; what was done offline is written once when
// it is sent, as the person who did it; a record that changed or went away comes back as a
// conflict; and all of it is one organisation's (ADR-005).
const TAG = `off${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const now = new Date();
const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
const queuedAt = new Date(now.getTime() - 3_600_000).toISOString();

let a: TestOrg;
let b: TestOrg;
let rep: SessionUser;
let reader: SessionUser;
let otherRep: SessionUser;
let stranger: SessionUser;
let accountId = "";
let contactId = "";
let leadId = "";
let eventId = "";
let n = 0;
const cid = () => `${TAG}-item-${(n += 1)}`;
const identity = () => ({ userId: rep.id, organisationId: a.id });

async function send(item: Record<string, unknown>, as: SessionUser = rep): Promise<SyncResult> {
  const { results } = await syncOffline(
    as,
    { identity: { userId: as.id, organisationId: as.organisationId }, items: [item] },
    now,
  );
  expect(results).toHaveLength(1);
  return results[0]!;
}

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  rep = await a.user("rep", "REP");
  reader = await a.user("reader", "READONLY");
  otherRep = await a.user("rep2", "REP");
  stranger = await b.user("admin", "ADMIN");
  const account = await a.db.account.create({
    data: { name: `${TAG} Chongwe Farms`, sector: "RETAIL", ownerId: rep.id },
  });
  accountId = account.id;
  contactId = (
    await a.db.contact.create({
      data: { accountId, firstName: "Mutale", lastName: TAG, phone: "+260977000111" },
    })
  ).id;
  leadId = (
    await a.db.lead.create({
      data: {
        company: `${TAG} Kafue Retail`,
        contactName: "Thandiwe Zulu",
        status: "NEW",
        ownerId: rep.id,
        notes: "Asked for a quote.",
      },
    })
  ).id;
  eventId = (
    await a.db.event.create({
      data: {
        title: `${TAG} Open day`,
        kind: "OPEN_DAY",
        startsAt: new Date(now.getTime() + 2 * 3_600_000),
        checkInToken: `${TAG}-token`,
      },
    })
  ).id;
  await a.db.eventAttendance.create({
    data: { eventId, contactId, name: "Mutale", status: "REGISTERED", source: "REGISTER" },
  });
  await a.db.task.create({
    data: {
      title: `${TAG} call back`,
      dueAt: new Date(now.getTime() - 60_000),
      ownerId: rep.id,
      leadId,
    },
  });
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("the offline copy", () => {
  it("holds today's tasks, the opened records and the next event's list", async () => {
    const snap = await getOfflineSnapshot(
      rep,
      [
        { type: "account", id: accountId },
        { type: "lead", id: leadId },
        { type: "opportunity", id: "missing" },
      ],
      now,
    );
    expect(snap.identity).toMatchObject({ userId: rep.id, organisationId: a.id });
    expect(snap.identity.organisationName).not.toBe("");
    expect(snap.canLog).toBe(true);
    expect(snap.tasks.map((t) => t.title)).toContain(`${TAG} call back`);
    expect(Array.isArray(snap.briefing.items)).toBe(true);
    expect(snap.records.map((r) => r.ref.type)).toEqual(["account", "lead"]);
    expect(snap.records[0]!.people.map((p) => p.id)).toEqual([contactId]);
    expect(snap.records[1]!.notes).toBe("Asked for a quote.");
    const event = snap.events.find((e) => e.id === eventId);
    expect(event?.attendees).toEqual([{ contactId, name: "Mutale", attended: false }]);
  });

  it("leaves out a record the person may not see, and is read-only for a read-only member", async () => {
    const mine = await getOfflineSnapshot(otherRep, [{ type: "account", id: accountId }], now);
    expect(mine.records).toEqual([]);
    expect(mine.tasks).toEqual([]);
    const read = await getOfflineSnapshot(reader, [], now);
    expect(read.canLog).toBe(false);
  });

  it("is one organisation's: another's member gets none of it", async () => {
    const theirs = await getOfflineSnapshot(
      stranger,
      [
        { type: "account", id: accountId },
        { type: "lead", id: leadId },
      ],
      now,
    );
    expect(theirs.records).toEqual([]);
    expect(theirs.events.some((e) => e.id === eventId)).toBe(false);
    expect(theirs.tasks).toEqual([]);
  });
});

describe("sending what was done offline", () => {
  it("writes an engagement once, however often it is sent", async () => {
    const item = {
      kind: "ENGAGEMENT",
      clientId: cid(),
      queuedAt,
      payload: {
        accountId,
        contactId,
        type: "MEETING",
        title: `${TAG} site visit`,
        date: yesterday,
      },
    };
    expect(await send(item)).toMatchObject({ status: "SYNCED", message: null });
    expect(await send(item)).toMatchObject({ status: "SYNCED" });
    const events = await a.db.engagementEvent.findMany({ where: { title: `${TAG} site visit` } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ accountId, contactId, createdById: rep.id, type: "MEETING" });
  });

  it("writes a note on an account to its timeline", async () => {
    const res = await send({
      kind: "NOTE",
      clientId: cid(),
      queuedAt,
      payload: {
        subject: { type: "account", id: accountId },
        text: `${TAG} wants fibre.\nTwo sites.`,
      },
    });
    expect(res.status).toBe("SYNCED");
    const note = await a.db.engagementEvent.findFirst({
      where: { accountId, type: "NOTE", title: `${TAG} wants fibre.` },
    });
    expect(note?.body).toContain("Two sites.");
  });

  it("adds a note to a lead's notes when nobody changed them", async () => {
    const res = await send({
      kind: "NOTE",
      clientId: cid(),
      queuedAt,
      payload: {
        subject: { type: "lead", id: leadId },
        text: "Wants fibre",
        base: "Asked for a quote.",
      },
    });
    expect(res.status).toBe("SYNCED");
    const lead = await a.db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead.notes).toMatch(/^Asked for a quote\.\n\n.+: Wants fibre$/);
    const audit = await a.db.auditLog.findFirst({
      where: { entity: "Lead", entityId: leadId, actorId: rep.id },
      orderBy: { at: "desc" },
    });
    expect(audit?.action).toBe("UPDATE");
  });

  it("shows a conflict when the lead's notes changed meanwhile, and keeps both when asked", async () => {
    const before = (await a.db.lead.findUniqueOrThrow({ where: { id: leadId } })).notes;
    const item = {
      kind: "NOTE",
      clientId: cid(),
      queuedAt,
      payload: {
        subject: { type: "lead", id: leadId },
        text: "Budget in May",
        base: "Asked for a quote.",
      },
    };
    const conflict = await send(item);
    expect(conflict.status).toBe("CONFLICT");
    expect(conflict.current).toBe(before);
    expect((await a.db.lead.findUniqueOrThrow({ where: { id: leadId } })).notes).toBe(before);
    // Sent again unchanged it is still a conflict: nothing was decided.
    expect((await send(item)).status).toBe("CONFLICT");
    const kept = await send({
      ...item,
      clientId: cid(),
      payload: { ...item.payload, base: before, keepBoth: true },
    });
    expect(kept.status).toBe("SYNCED");
    const after = (await a.db.lead.findUniqueOrThrow({ where: { id: leadId } })).notes;
    expect(after).toContain(before!);
    expect(after).toMatch(/: Budget in May$/);
  });

  it("checks a person in at the time it was tapped, and says so when they already were", async () => {
    const item = { kind: "CHECK_IN", clientId: cid(), queuedAt, payload: { eventId, contactId } };
    expect(await send(item)).toMatchObject({ status: "SYNCED", message: null });
    const row = await a.db.eventAttendance.findFirstOrThrow({ where: { eventId, contactId } });
    expect(row.status).toBe("ATTENDED");
    expect(row.checkedInAt?.toISOString()).toBe(queuedAt);
    const again = await send({ ...item, clientId: cid() });
    expect(again.status).toBe("SYNCED");
    expect(again.message).toMatch(/^Already checked in/);
    expect(await a.db.eventAttendance.count({ where: { eventId, contactId } })).toBe(1);
  });

  it("a record that went away is a conflict, not a loss", async () => {
    const gone = await send({
      kind: "NOTE",
      clientId: cid(),
      queuedAt,
      payload: { subject: { type: "lead", id: "no-such-lead" }, text: "x" },
    });
    expect(gone.status).toBe("CONFLICT");
    const account = await send({
      kind: "ENGAGEMENT",
      clientId: cid(),
      queuedAt,
      payload: { accountId: "no-such-account", type: "DEMO", title: "Demo", date: yesterday },
    });
    expect(account.status).toBe("CONFLICT");
    const event = await send({
      kind: "CHECK_IN",
      clientId: cid(),
      queuedAt,
      payload: { eventId: "no-such-event", contactId },
    });
    expect(event.status).toBe("CONFLICT");
  });

  it("refuses what the person may not do or what is not valid, with the reason", async () => {
    const forbidden = await send(
      { kind: "CHECK_IN", clientId: cid(), queuedAt, payload: { eventId, contactId } },
      reader,
    );
    expect(forbidden.status).toBe("REJECTED");
    const future = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
    const invalid = await send({
      kind: "ENGAGEMENT",
      clientId: cid(),
      queuedAt,
      payload: { accountId, type: "MEETING", title: "Tomorrow", date: future },
    });
    expect(invalid.status).toBe("REJECTED");
    expect(invalid.message).toMatch(/date/i);
    const unreadable = await send({ kind: "NOTE", clientId: cid(), queuedAt, payload: {} });
    expect(unreadable.status).toBe("REJECTED");
    // A refusal is final: the same item gets the same answer.
    expect((await a.db.offlineSync.findMany({ where: { status: "REJECTED" } })).length).toBe(2);
  });

  it("a colleague cannot write on a record they may not see", async () => {
    const res = await send(
      {
        kind: "ENGAGEMENT",
        clientId: cid(),
        queuedAt,
        payload: { accountId, type: "MEETING", title: `${TAG} not mine`, date: yesterday },
      },
      otherRep,
    );
    expect(res.status).toBe("CONFLICT");
    expect(await a.db.engagementEvent.count({ where: { title: `${TAG} not mine` } })).toBe(0);
  });

  it("refuses a queue made by someone else, or in another organisation", async () => {
    const items = [
      { kind: "CHECK_IN", clientId: cid(), queuedAt, payload: { eventId, contactId } },
    ];
    expect((await caught(syncOffline(otherRep, { identity: identity(), items }, now))).code).toBe(
      "CONFLICT",
    );
    expect((await caught(syncOffline(stranger, { identity: identity(), items }, now))).code).toBe(
      "CONFLICT",
    );
    expect((await caught(syncOffline(rep, { identity: identity(), items: [] }, now))).code).toBe(
      "VALIDATION",
    );
  });

  it("is one organisation's: another's member cannot write here even with the ids", async () => {
    const res = await send(
      {
        kind: "ENGAGEMENT",
        clientId: cid(),
        queuedAt,
        payload: { accountId, type: "MEETING", title: `${TAG} across`, date: yesterday },
      },
      stranger,
    );
    expect(res.status).toBe("CONFLICT");
    const note = await send(
      {
        kind: "NOTE",
        clientId: cid(),
        queuedAt,
        payload: { subject: { type: "lead", id: leadId }, text: "x", keepBoth: true },
      },
      stranger,
    );
    expect(note.status).toBe("CONFLICT");
    expect(await a.db.engagementEvent.count({ where: { title: `${TAG} across` } })).toBe(0);
    expect(await b.db.offlineSync.count({ where: { status: "SYNCED" } })).toBe(0);
  });
});
