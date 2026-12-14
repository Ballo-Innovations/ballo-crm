import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  placeCall,
  refreshCall,
  saveVoicemailMessage,
  wrapUpCall,
  type CallDeps,
} from "./mutations";
import { getCallList, getCallSettings } from "./queries";

// E14-11 against a real database and a stand-in for the mock phone service: a call is logged
// with its start, length and outcome without typing, the rep adds a note and a next task, a
// call list goes through leads or tasks, the saved voicemail message is left with one click, a
// number on the do-not-contact list cannot be called, and a provider error is a clear message.
const TAG = `cl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const NOW = new Date("2031-03-05T08:00:00.000Z");
const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};

let org: TestOrg;
let rep: SessionUser;
let other: SessionUser;
let viewer: SessionUser;
let accountId = "";
let contactId = "";
let requests: HttpRequest[] = [];
let down = false;
let ringing = false;
let n = 0;

/** The mock phone service: the number's last two digits decide how the call ends. */
const http: HttpClient = async (req) => {
  requests.push(req);
  if (down) return { status: 503, body: { detail: "The phone service is down." } };
  if (req.method === "GET") {
    return ringing
      ? { status: 200, body: { status: "ringing" } }
      : { status: 200, body: { status: "COMPLETED", outcome: "ANSWERED", durationSeconds: 95 } };
  }
  const { to, voicemail } = req.body as { to: string; voicemail?: string };
  const tail = to.slice(-2);
  const outcome =
    tail === "01" ? "NO_ANSWER" : tail === "02" ? "BUSY" : tail === "03" ? "VOICEMAIL" : "ANSWERED";
  n += 1;
  if (ringing) return { status: 200, body: { callId: `${TAG}-call-${n}`, status: "ringing" } };
  return {
    status: 200,
    body: {
      callId: `${TAG}-call-${n}`,
      status: "COMPLETED",
      outcome,
      durationSeconds: outcome === "ANSWERED" ? 200 : 0,
      voicemailLeft: !!voicemail && outcome !== "ANSWERED" && outcome !== "BUSY",
      startedAt: NOW.toISOString(),
    },
  };
};
const deps: CallDeps = { config, http, clock: () => NOW, from: "+260211250000" };
const lead = (data: Record<string, unknown> = {}) =>
  org.db.lead.create({
    data: {
      company: `${TAG} Leadco ${++n}`,
      contactName: "Thandiwe Zulu",
      // Never ends in 01, 02 or 03, which the phone service answers as not reached.
      phone: `+2609551${String(1000 + n).slice(-4)}9`,
      status: "NEW",
      ownerId: rep.id,
      ...data,
    },
  });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP");
  other = await org.user("other", "REP");
  viewer = await org.user("ro", "READONLY");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Retail`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Mutale", lastName: "Phiri", phone: "+260971234567" },
    })
  ).id;
});

afterAll(async () => {
  await org?.remove();
});

beforeEach(async () => {
  requests = [];
  down = false;
  ringing = false;
  await org.db.integrationLog.deleteMany({});
});

describe("calling a contact", () => {
  it("logs a CALL event with its start, length and outcome, and one integration log row", async () => {
    const call = await placeCall(rep, { type: "contact", id: contactId }, deps);
    expect(call).toMatchObject({
      ref: { kind: "event" },
      ended: true,
      outcome: "ANSWERED",
      durationSeconds: 200,
      startedAt: NOW.toISOString(),
      voicemailLeft: false,
    });
    expect(requests[0]!.body).toEqual({ to: "+260971234567", from: "+260211250000" });
    const event = await org.db.engagementEvent.findUniqueOrThrow({ where: { id: call.ref.id } });
    expect(event).toMatchObject({
      accountId,
      contactId,
      type: "CALL",
      title: "Call with Mutale Phiri",
      body: "Answered · 3m 20s",
      createdById: rep.id,
    });
    expect(event.occurredAt.toISOString()).toBe(NOW.toISOString());
    expect(event.meta).toMatchObject({
      callId: call.callId,
      direction: "OUT",
      outcome: "ANSWERED",
      durationSeconds: 200,
      ended: true,
    });
    const logs = await org.db.integrationLog.findMany({ where: { adapter: "TELEPHONY" } });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.status).toBe("OK");
  });

  it("the rep adds a note and a next task when it ends", async () => {
    const call = await placeCall(rep, { type: "contact", id: contactId }, deps);
    const done = await wrapUpCall(rep, {
      ref: call.ref,
      note: "Wants the quote by Friday.",
      task: { title: "Send Mutale the quote", dueDate: "2031-03-07", dueTime: "10:00" },
    });
    expect(done.noted).toBe(true);
    expect(
      (await org.db.engagementEvent.findUniqueOrThrow({ where: { id: call.ref.id } })).body,
    ).toBe("Answered · 3m 20s\nWants the quote by Friday.");
    const task = await org.db.task.findUniqueOrThrow({ where: { id: done.taskId! } });
    expect(task).toMatchObject({
      title: "Send Mutale the quote",
      kind: "CALL",
      accountId,
      ownerId: rep.id,
      doneAt: null,
    });
    // Nothing to add is fine; a bad task is refused and names the field.
    expect(await wrapUpCall(rep, { ref: call.ref })).toEqual({ noted: false, taskId: null });
    const bad = await caught(
      wrapUpCall(rep, { ref: call.ref, task: { title: " ", dueDate: "2031-03-07" } }),
    );
    expect(bad.code).toBe("VALIDATION");
  });

  it("a provider error is a clear message, logged, and nothing is put on the timeline", async () => {
    down = true;
    const before = await org.db.engagementEvent.count({});
    const err = await caught(placeCall(rep, { type: "contact", id: contactId }, deps));
    expect(err.code).toBe("INTERNAL");
    expect(err.message).toBe(
      "The call could not be placed: The phone service is down. Try again in a moment.",
    );
    expect(await org.db.engagementEvent.count({})).toBe(before);
    expect(
      (await org.db.integrationLog.findMany({ where: { adapter: "TELEPHONY" } })).map(
        (l) => l.status,
      ),
    ).toEqual(["FAILED"]);
  });

  it("refuses a person with no number, a record the caller cannot open and a read-only user", async () => {
    const noPhone = await org.db.contact.create({
      data: { accountId, firstName: "No", lastName: "Phone" },
    });
    expect((await caught(placeCall(rep, { type: "contact", id: noPhone.id }, deps))).message).toBe(
      "Add a phone number to this contact first.",
    );
    expect((await caught(placeCall(other, { type: "contact", id: contactId }, deps))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(placeCall(viewer, { type: "contact", id: contactId }, deps))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(placeCall(rep, { type: "person", id: contactId }, deps))).code).toBe(
      "VALIDATION",
    );
    expect(requests).toHaveLength(0);
  });

  it("a number on the do-not-contact list cannot be called", async () => {
    const blocked = await org.db.contact.create({
      data: { accountId, firstName: "Chola", lastName: "Banda", phone: "+260972222222" },
    });
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: "+260972222222" } });
    const err = await caught(placeCall(rep, { type: "contact", id: blocked.id }, deps));
    expect(err.code).toBe("VALIDATION");
    expect(err.message).toBe("Chola Banda is on the do-not-contact list and can't be called.");
    expect(requests).toHaveLength(0);
    expect(await org.db.integrationLog.count({})).toBe(0);
  });
});

describe("calling a lead", () => {
  it("logs the call on the lead's thread and marks a new lead contacted when it was reached", async () => {
    const l = await lead();
    const call = await placeCall(rep, { type: "lead", id: l.id }, deps);
    expect(call).toMatchObject({ ref: { kind: "leadMessage" }, outcome: "ANSWERED" });
    const message = await org.db.leadMessage.findUniqueOrThrow({ where: { id: call.ref.id } });
    expect(message).toMatchObject({
      leadId: l.id,
      channel: "PHONE",
      direction: "OUT",
      body: "Answered · 3m 20s",
      status: "ENDED",
      sentById: rep.id,
    });
    const after = await org.db.lead.findUniqueOrThrow({ where: { id: l.id } });
    expect(after.status).toBe("CONTACTED");
    expect(after.firstTouchAt).not.toBeNull();

    const done = await wrapUpCall(rep, {
      ref: call.ref,
      note: "Asked for a site visit.",
      task: { title: "Book the site visit", dueDate: "2031-03-06" },
    });
    expect((await org.db.leadMessage.findUniqueOrThrow({ where: { id: call.ref.id } })).body).toBe(
      "Answered · 3m 20s\nAsked for a site visit.",
    );
    expect(await org.db.task.findUniqueOrThrow({ where: { id: done.taskId! } })).toMatchObject({
      leadId: l.id,
      title: "Book the site visit",
    });
  });

  it("no answer and busy are logged as such and leave a new lead new", async () => {
    const missed = await lead({ phone: "+260955000001" });
    const busy = await lead({ phone: "+260955000002" });
    expect((await placeCall(rep, { type: "lead", id: missed.id }, deps)).outcome).toBe("NO_ANSWER");
    const b = await placeCall(rep, { type: "lead", id: busy.id }, deps);
    expect(b).toMatchObject({ outcome: "BUSY", durationSeconds: 0 });
    expect((await org.db.leadMessage.findUniqueOrThrow({ where: { id: b.ref.id } })).body).toBe(
      "Busy",
    );
    for (const l of [missed, busy]) {
      expect((await org.db.lead.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("NEW");
    }
  });

  it("the saved voicemail message is left with one click, where the provider can", async () => {
    const l = await lead({ phone: "+260955000003" });
    const none = await caught(placeCall(rep, { type: "lead", id: l.id, voicemail: true }, deps));
    expect(none.message).toBe("Save a voicemail message first.");

    await saveVoicemailMessage(rep, { message: "  Hello, please call me back.  " });
    expect(await getCallSettings(rep, deps)).toMatchObject({
      canCall: true,
      voicemailMessage: "Hello, please call me back.",
      voicemailSupported: true,
    });
    const call = await placeCall(rep, { type: "lead", id: l.id, voicemail: true }, deps);
    expect(call).toMatchObject({ outcome: "VOICEMAIL", voicemailLeft: true });
    expect(requests.at(-1)!.body).toMatchObject({ voicemail: "Hello, please call me back." });
    expect((await org.db.leadMessage.findUniqueOrThrow({ where: { id: call.ref.id } })).body).toBe(
      "Voicemail · message left",
    );
    // The message is the caller's own: a colleague has none, and the log does not hold it.
    expect((await getCallSettings(other, deps)).voicemailMessage).toBe("");
    expect(JSON.stringify(await org.db.integrationLog.findMany({}))).not.toContain("call me back");

    // Where the provider cannot leave one, the button's call is refused.
    const off = await caught(
      placeCall(
        rep,
        { type: "lead", id: l.id, voicemail: true },
        { ...deps, voicemailSupported: false },
      ),
    );
    expect(off.message).toBe("Save a voicemail message first.");
    await saveVoicemailMessage(rep, { message: "" });
    expect((await getCallSettings(rep, deps)).voicemailMessage).toBe("");
  });

  it("a call that is still ringing is followed until it ends", async () => {
    const l = await lead();
    ringing = true;
    const call = await placeCall(rep, { type: "lead", id: l.id }, deps);
    expect(call).toMatchObject({ ended: false, outcome: null, durationSeconds: null });
    expect(
      await org.db.leadMessage.findUniqueOrThrow({ where: { id: call.ref.id } }),
    ).toMatchObject({ body: "Ringing", status: "RINGING" });
    expect((await refreshCall(rep, call.ref, deps)).ended).toBe(false);
    // The provider not answering leaves the call as it was.
    down = true;
    expect((await refreshCall(rep, call.ref, deps)).ended).toBe(false);
    down = false;
    ringing = false;
    const ended = await refreshCall(rep, call.ref, deps);
    expect(ended).toMatchObject({ ended: true, outcome: "ANSWERED", durationSeconds: 95 });
    expect(
      await org.db.leadMessage.findUniqueOrThrow({ where: { id: call.ref.id } }),
    ).toMatchObject({ body: "Answered · 1m 35s", status: "ENDED" });
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("CONTACTED");
    // Once it has ended the provider is not asked again.
    const asked = requests.length;
    expect((await refreshCall(rep, call.ref, deps)).outcome).toBe("ANSWERED");
    expect(requests).toHaveLength(asked);
    // Another rep cannot follow or wrap up this rep's call.
    expect((await caught(refreshCall(other, call.ref, deps))).code).toBe("NOT_FOUND");
    expect((await caught(wrapUpCall(other, { ref: call.ref, note: "x" }))).code).toBe("NOT_FOUND");
  });
});

describe("the call list", () => {
  it("goes through the leads of a filter that have a number, marking the blocked", async () => {
    await org.db.lead.deleteMany({});
    const a = await lead({ company: `${TAG} Alpha Mills`, contactName: "Abel" });
    await lead({ company: `${TAG} Alpha Stores`, contactName: "", phone: null });
    await lead({ company: `${TAG} Alpha Farms`, contactName: "Chola", phone: "+260972222222" });
    // The same number again, on an older lead: one number is called once, the newest lead's.
    await lead({
      company: `${TAG} Alpha Twin`,
      contactName: "Abel again",
      phone: a.phone,
      createdAt: new Date("2020-01-01T00:00:00Z"),
    });
    await lead({ company: `${TAG} Alpha Won`, status: "CONVERTED" });
    await lead({ company: `${TAG} Beta`, contactName: "Bwalya" });
    await lead({ company: `${TAG} Alpha Other`, ownerId: other.id });

    const list = await getCallList(rep, { source: "leads", q: "Alpha" }, NOW);
    expect(list.items.map((i) => i.name).sort()).toEqual(["Abel", "Chola"]);
    expect(list.withoutPhone).toBe(1);
    expect(list.capped).toBe(false);
    const chola = list.items.find((i) => i.name === "Chola")!;
    expect(chola).toMatchObject({ blocked: true, about: `${TAG} Alpha Farms`, task: null });
    expect(list.items.find((i) => i.name === "Abel")).toMatchObject({
      blocked: false,
      target: { type: "lead", id: a.id },
    });
    // The status filter of the Leads page applies; an unknown status is ignored.
    expect(
      (await getCallList(rep, { source: "leads", status: ["CONVERTED", "NOPE"] }, NOW)).items,
    ).toHaveLength(1);
    // A read-only user gets an empty list, not an error.
    expect((await getCallList(viewer, { source: "leads" }, NOW)).items).toEqual([]);
    expect((await caught(getCallList(rep, { source: "everyone" }, NOW))).code).toBe("VALIDATION");
  });

  it("goes through the caller's own call tasks that are due, oldest first", async () => {
    await org.db.task.deleteMany({});
    const l = await lead({ company: `${TAG} Taskco`, contactName: "Namwinga" });
    const task = (data: Record<string, unknown>) =>
      org.db.task.create({
        data: { title: "Call", kind: "CALL", dueAt: NOW, ownerId: rep.id, ...data } as never,
      });
    const onLead = await task({ title: "Call Namwinga", leadId: l.id });
    const onAccount = await task({
      title: "Call Kafue",
      accountId,
      dueAt: new Date(NOW.getTime() - 86_400_000),
    });
    await task({ title: "Later", leadId: l.id, dueAt: new Date(NOW.getTime() + 5 * 86_400_000) });
    await task({ title: "Done", leadId: l.id, doneAt: NOW });
    await task({ title: "Not a call", leadId: l.id, kind: "EMAIL" });
    await task({ title: "Someone else's", leadId: l.id, ownerId: other.id });

    const list = await getCallList(rep, { source: "tasks" }, NOW);
    expect(list.items.map((i) => i.task?.title)).toEqual(["Call Kafue", "Call Namwinga"]);
    expect(list.items[0]).toMatchObject({
      key: `task:${onAccount.id}`,
      target: { type: "contact" },
      about: `${TAG} Kafue Retail`,
    });
    expect(list.items[1]).toMatchObject({
      key: `task:${onLead.id}`,
      target: { type: "lead", id: l.id },
      name: "Namwinga",
    });
  });
});
