import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { FORM_CLOSED_MESSAGE } from "@/lib/organisation-access";
import { createTestOrg, type TestOrg } from "@/test/tenant";
import { submitWebsiteEnquiry } from "@/modules/pipeline/intake/handler";
import { createRateLimiter } from "@/modules/pipeline/intake/service";
import { createTask } from "@/modules/tasks/mutations";

import {
  cancelCallback,
  changeCallback,
  restoreCallback,
  saveCallbackNote,
  type CallbackOpts,
} from "./mutations";
import { getEnquiryView } from "./queries";
import { AFTERNOON_GONE } from "./service";
import { CALLBACK_TOKEN_SECONDS, signCallbackToken, verifyCallbackToken } from "./token";

// The public enquiry page (page review option C) against a real database: "Call me back" and
// "Email us" from the website form, the CALL task a call request books, and what the
// confirmation's token lets a visitor change. Each organisation is the test's own (ADR-005).
const TAG = `eq${Date.now().toString(36)}`;
const SECRET = "enquiry-test-secret-0123456789abcdefghij";
const at = (local: string) => new Date(`${local}:00+02:00`);
// Tue 15 Dec 2026, 10:40 in Lusaka. The team answers within an hour, so by 11:40.
const NOW = at("2026-12-15T10:40");
const seconds = (d: Date) => Math.floor(d.getTime() / 1000);

let org: TestOrg;
let school: TestOrg;
let off: TestOrg;
let readOnly: TestOrg;
let rep: SessionUser;
let manager: SessionUser;

const freshLimiter = () => createRateLimiter({ limit: 1000, windowMs: 60_000 });

function send(raw: Record<string, string>, over: { now?: Date; slug?: string } = {}) {
  return submitWebsiteEnquiry(
    { website: "", ...raw },
    {
      clientKey: `${TAG}-form`,
      organisationSlug: over.slug ?? org.slug,
      now: over.now ?? NOW,
      secret: SECRET,
      limiter: freshLimiter(),
    },
  );
}

const page = (over: Partial<CallbackOpts> = {}): CallbackOpts => ({
  clientKey: `${TAG}-page`,
  now: NOW,
  secret: SECRET,
  limiter: freshLimiter(),
  ...over,
});

/** Asks for a call from this number and answers the token, the lead and the task. */
async function book(phone: string, when = "ASAP", name = "Mutale Bwalya") {
  const r = await send({ path: "call", phone, contactName: name, when });
  if (!r.ok || r.receipt.path !== "call" || !r.receipt.token) {
    throw new Error(`no call booked: ${JSON.stringify(r)}`);
  }
  const lead = await org.db.lead.findFirstOrThrow({ where: { phone: r.receipt.phone } });
  const task = await org.db.task.findFirstOrThrow({ where: { leadId: lead.id, kind: "CALL" } });
  return { token: r.receipt.token, receipt: r.receipt, lead, task };
}

const taskOf = (id: string) => org.db.task.findUniqueOrThrow({ where: { id } });
const leadOf = (id: string) => org.db.lead.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  org = await createTestOrg(TAG, `${TAG} Luangwa Networks`);
  // The longest-standing manager takes calls nobody owns; the rep owns accounts and leads.
  manager = await org.user("mgr", "MANAGER");
  await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");

  school = await createTestOrg(`${TAG}s`, `${TAG} Mukuba Academy`);
  await db.organisation.update({ where: { id: school.id }, data: { industryPack: "school" } });
  await school.user("head", "ADMIN");
  for (const [key, name, order] of [
    ["EARLY_YEARS", "Early years", 101],
    ["PRIMARY", "Primary", 102],
    ["SECONDARY", "Secondary", 103],
  ] as const) {
    await school.db.sectorOption.create({ data: { key, name, order } });
  }

  off = await createTestOrg(`${TAG}o`, `${TAG} Chongwe Cold Chain`);
  await off.user("admin", "ADMIN");
  await off.db.leadSource.create({ data: { key: "web-form", enabled: false } });

  readOnly = await createTestOrg(`${TAG}r`, `${TAG} Kafue Valley Foods`);
  // Its trial ended on 1 Dec: read-only from then on (E12-11).
  await db.organisation.update({
    where: { id: readOnly.id },
    data: { status: "TRIALING", plan: "GROWTH", trialEndsAt: at("2026-12-01T00:00") },
  });
}, 120_000);

afterAll(async () => {
  for (const o of [org, school, off, readOnly]) await o?.remove();
  await db.$disconnect();
});

describe("Call me back", () => {
  it("makes a lead with a phone and no email, its reply due by the call, and a CALL task", async () => {
    const r = await send({
      path: "call",
      phone: "97 555 0101",
      contactName: "Mutale Bwalya",
      when: "ASAP",
      consent: "on",
    });

    expect(r).toMatchObject({
      ok: true,
      receipt: {
        path: "call",
        phone: "+260975550101",
        name: "Mutale Bwalya",
        slot: { when: "ASAP", dueAt: at("2026-12-15T11:40").toISOString(), until: null },
      },
    });
    const lead = await org.db.lead.findFirstOrThrow({ where: { phone: "+260975550101" } });
    expect(lead).toMatchObject({
      channel: "WEB_FORM",
      email: null,
      contactName: "Mutale Bwalya",
      ownerId: null,
      slaDueAt: at("2026-12-15T11:40"),
    });
    expect(lead.notes).toContain("Wants a call back by 11:40 on Tue 15 Dec.");
    expect(lead.intake).toMatchObject({
      form: "enquiry",
      reply: "CALL",
      phone: "+260975550101",
      email: null,
      consent: {
        given: true,
        text: `Send me news and offers from ${TAG} Luangwa Networks. You can stop them at any time.`,
      },
      call: { when: "ASAP", status: "REQUESTED" },
    });

    // Nobody owns the lead yet: the longest-standing manager takes the call.
    const task = await org.db.task.findFirstOrThrow({ where: { leadId: lead.id } });
    expect(task).toMatchObject({
      kind: "CALL",
      title: "Call back Mutale Bwalya",
      ownerId: manager.id,
      dueAt: at("2026-12-15T11:40"),
      doneAt: null,
      note: "Call back asked for on the website form: by 11:40 on Tue 15 Dec.\nPhone: +260 97 555 0101",
    });

    const token = !r.ok || r.receipt.path !== "call" ? null : r.receipt.token;
    expect(verifyCallbackToken(token ?? "", SECRET, seconds(NOW))).toEqual({
      organisationId: org.id,
      leadId: lead.id,
      taskId: task.id,
      expires: seconds(NOW) + CALLBACK_TOKEN_SECONDS,
    });
  });

  it("gives the call to whoever owns the lead the caller already has", async () => {
    const mine = await org.db.lead.create({
      data: {
        company: `${TAG} Chipata Agro`,
        contactName: "Chanda Mulenga",
        phone: "+260975550102",
        ownerId: rep.id,
        status: "NEW",
      },
    });

    const r = await send({
      path: "call",
      phone: "0975 550 102",
      contactName: "Chanda Mulenga",
      when: "AFTERNOON",
    });

    expect(r).toMatchObject({ ok: true, receipt: { slot: { when: "AFTERNOON" } } });
    expect(await org.db.lead.count({ where: { phone: "+260975550102" } })).toBe(1);
    const task = await org.db.task.findFirstOrThrow({ where: { leadId: mine.id } });
    expect(task).toMatchObject({ ownerId: rep.id, dueAt: at("2026-12-15T14:00") });
    const lead = await leadOf(mine.id);
    // Nobody had answered: the reply is now due when the call is.
    expect(lead.slaDueAt).toEqual(at("2026-12-15T14:00"));
    expect(lead.notes).toContain("Wants a call back between 14:00 and 17:00 on Tue 15 Dec.");
  });

  it("puts the call on the account of a known contact, and keeps their consent on the contact", async () => {
    const account = await org.db.account.create({
      data: { name: `${TAG} Mwanza Hardware`, sector: "RETAIL", ownerId: rep.id },
    });
    const contact = await org.db.contact.create({
      data: { accountId: account.id, firstName: "Grace", lastName: "Mwanza", phone: "+260975550103" },
    });

    const r = await send({
      path: "call",
      phone: "+260 97 555 0103",
      contactName: "Grace Mwanza",
      when: "MORNING",
      consent: "true",
    });

    expect(r).toMatchObject({
      ok: true,
      receipt: { slot: { when: "MORNING", dueAt: at("2026-12-16T08:00").toISOString() } },
    });
    const task = await org.db.task.findFirstOrThrow({ where: { accountId: account.id } });
    expect(task).toMatchObject({ kind: "CALL", ownerId: rep.id, leadId: null });
    expect(await org.db.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      consentMarketing: true,
      consentSource: "form:enquiry",
      consentAt: NOW,
    });
    const token = !r.ok || r.receipt.path !== "call" ? null : r.receipt.token;
    expect(verifyCallbackToken(token ?? "", SECRET, seconds(NOW))).toMatchObject({
      leadId: null,
      taskId: task.id,
    });
  });

  it("says when this afternoon has gone, and stores nothing", async () => {
    const r = await send(
      { path: "call", phone: "97 555 0104", contactName: "Bupe Banda", when: "AFTERNOON" },
      { now: at("2026-12-15T16:40") },
    );

    expect(r).toEqual({
      ok: false,
      code: "VALIDATION",
      message: "Check the highlighted fields.",
      fields: { when: AFTERNOON_GONE },
    });
    expect(await org.db.lead.count({ where: { phone: "+260975550104" } })).toBe(0);
  });

  it("asks for a phone number it can call", async () => {
    const r = await send({ path: "call", phone: "12345", contactName: "" });

    expect(r).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fields: {
        phone: "Enter a phone number like 97 555 0142.",
        contactName: "Enter your name.",
      },
    });
  });
});

describe("Email us", () => {
  it("makes a lead with an email, its reply due by the response time, and no task", async () => {
    const email = `ruth@${TAG}-solar.co.zm`;
    const r = await send({
      path: "email",
      contactName: "Ruth Phiri",
      email,
      company: `${TAG} Kafue Solar`,
      message: "Fibre for two offices in Kafue.",
    });

    expect(r).toEqual({
      ok: true,
      receipt: { path: "email", replyBy: at("2026-12-15T11:40").toISOString(), email },
    });
    const lead = await org.db.lead.findFirstOrThrow({ where: { email } });
    expect(lead).toMatchObject({
      company: `${TAG} Kafue Solar`,
      phone: null,
      slaDueAt: at("2026-12-15T11:40"),
    });
    expect(lead.intake).toMatchObject({ reply: "EMAIL", consent: { given: false } });
    expect(await org.db.task.count({ where: { leadId: lead.id } })).toBe(0);
  });

  it("asks a school for the grade, files it under the section, and names the lead after the parent", async () => {
    const email = `patrick@${TAG}-mail.co.zm`;
    const r = await send(
      { path: "email", contactName: "Patrick Chirwa", email, grade: "Grade 4" },
      { slug: school.slug },
    );

    expect(r).toMatchObject({ ok: true, receipt: { path: "email" } });
    const lead = await school.db.lead.findFirstOrThrow({ where: { email } });
    expect(lead).toMatchObject({ company: "Patrick Chirwa", sector: "PRIMARY" });
    expect(lead.notes).toContain("Grade: Grade 4.");
    expect(lead.intake).toMatchObject({
      grade: "Grade 4",
      consent: { text: expect.stringContaining("news and open day invitations") },
    });
  });

  it("refuses a grade that is not on the list", async () => {
    const r = await send(
      { path: "email", contactName: "Patrick Chirwa", email: `p2@${TAG}.zm`, grade: "Grade 13" },
      { slug: school.slug },
    );

    expect(r).toMatchObject({ ok: false, fields: { grade: "Pick a grade from the list." } });
  });
});

describe("a closed form", () => {
  it("takes nothing when the organisation switched its website form off", async () => {
    const r = await send(
      { path: "call", phone: "97 555 0105", contactName: "Bupe Banda" },
      { slug: off.slug },
    );

    expect(r).toEqual({ ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE });
    expect(await off.db.lead.count()).toBe(0);
    expect(await off.db.task.count()).toBe(0);
  });

  it("takes nothing in a read-only organisation", async () => {
    const r = await send(
      { path: "email", contactName: "Bupe Banda", email: `bupe@${TAG}.zm` },
      { slug: readOnly.slug },
    );

    expect(r).toEqual({ ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE });
    expect(await readOnly.db.lead.count()).toBe(0);
  });

  it("answers a bot like a person, with no token and nothing stored", async () => {
    const r = await send({
      path: "call",
      phone: "97 555 0106",
      contactName: "Bot",
      website: "http://spam.example",
    });

    expect(r).toMatchObject({ ok: true, receipt: { path: "call", token: null } });
    expect(await org.db.lead.count({ where: { phone: "+260975550106" } })).toBe(0);
  });
});

describe("Add a note for the caller", () => {
  it("saves the note on the task, and an empty note takes it away", async () => {
    const { token, task } = await book("97 555 0110");

    expect(
      await saveCallbackNote(token, { note: " Ask for Mutale,  the office line is busy " }, page()),
    ).toEqual({ ok: true });
    expect((await taskOf(task.id)).note).toBe(
      `${task.note}\nTheir note: Ask for Mutale, the office line is busy`,
    );

    expect(await saveCallbackNote(token, { note: "" }, page())).toEqual({ ok: true });
    expect((await taskOf(task.id)).note).toBe(task.note);
  });

  it("keeps a note to 300 characters", async () => {
    const { token } = await book("97 555 0111");

    expect(await saveCallbackNote(token, { note: "x".repeat(301) }, page())).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fields: { note: "Keep the note under 300 characters." },
    });
  });
});

describe("Change the number", () => {
  it("moves the same task and lead to the new number, name and time", async () => {
    const { token, task, lead } = await book("97 555 0120");

    const r = await changeCallback(
      token,
      { contactName: "Mutale Banda", phone: "96 555 0120", when: "MORNING" },
      page(),
    );

    expect(r).toEqual({
      ok: true,
      phone: "+260965550120",
      name: "Mutale Banda",
      slot: {
        when: "MORNING",
        dueAt: at("2026-12-16T08:00").toISOString(),
        until: at("2026-12-16T12:00").toISOString(),
      },
    });
    expect(await taskOf(task.id)).toMatchObject({
      title: "Call back Mutale Banda",
      dueAt: at("2026-12-16T08:00"),
      note: "Call back asked for on the website form: between 08:00 and 12:00 on Wed 16 Dec.\nPhone: +260 96 555 0120",
    });
    const after = await leadOf(lead.id);
    expect(after).toMatchObject({
      phone: "+260965550120",
      contactName: "Mutale Banda",
      slaDueAt: at("2026-12-16T08:00"),
    });
    expect(after.notes).toContain(
      "Call back changed on the website form: +260 96 555 0120, between 08:00 and 12:00 on Wed 16 Dec.",
    );
    expect(after.intake).toMatchObject({ call: { when: "MORNING", phone: "+260965550120" } });
    expect(await org.db.task.count({ where: { leadId: lead.id } })).toBe(1);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Task", entityId: task.id, action: "UPDATE" },
    });
    expect(audit?.actorId).toBeNull();
  });

  it("leaves a number and name a rep already changed on the lead", async () => {
    const { token, lead } = await book("97 555 0121");
    await org.db.lead.update({
      where: { id: lead.id },
      data: { phone: "+260211555010", contactName: "Mr M. Bwalya" },
    });

    await changeCallback(token, { contactName: "Mutale", phone: "96 555 0121" }, page());

    expect(await leadOf(lead.id)).toMatchObject({
      phone: "+260211555010",
      contactName: "Mr M. Bwalya",
    });
  });

  it("checks the new number", async () => {
    const { token } = await book("97 555 0122");

    expect(
      await changeCallback(token, { contactName: "Mutale", phone: "" }, page()),
    ).toMatchObject({
      ok: false,
      code: "VALIDATION",
      fields: { phone: "Enter your phone number, so we can call you." },
    });
  });
});

describe("Cancel the call, and Undo", () => {
  it("closes the task with a note, records it on the lead, and opens it again", async () => {
    const { token, task, lead } = await book("97 555 0130");

    expect(await cancelCallback(token, page())).toEqual({ ok: true });
    const cancelled = await taskOf(task.id);
    expect(cancelled.doneAt).toEqual(NOW);
    expect(cancelled.note).toBe(
      `${task.note}\nCancelled by them on the website form, 15 Dec 2026, 10:40.`,
    );
    const leadAfter = await leadOf(lead.id);
    expect(leadAfter.notes).toContain(
      "Call back cancelled by them on the website form, 15 Dec 2026, 10:40.",
    );
    expect(leadAfter.intake).toMatchObject({ call: { status: "CANCELLED" } });
    // A second tap changes nothing; a cancelled call is not changed.
    expect(await cancelCallback(token, page())).toEqual({ ok: true });
    expect(
      await changeCallback(token, { contactName: "Mutale", phone: "96 555 0130" }, page()),
    ).toMatchObject({ ok: false, code: "CONFLICT" });

    expect(await restoreCallback(token, page())).toEqual({ ok: true });
    expect(await taskOf(task.id)).toMatchObject({ doneAt: null, note: task.note });
    const restored = await leadOf(lead.id);
    expect(restored.notes).toContain(
      "Call back asked for again on the website form, 15 Dec 2026, 10:40.",
    );
    expect(restored.intake).toMatchObject({ call: { status: "REQUESTED" } });
  });

  it("books a call asked for again after its time as soon as we can", async () => {
    const { token, task } = await book("97 555 0131");
    await cancelCallback(token, page());

    const later = at("2026-12-15T12:30");
    const r = await restoreCallback(token, page({ now: later }));

    expect(r).toEqual({
      ok: true,
      slot: { when: "ASAP", dueAt: at("2026-12-15T13:30").toISOString(), until: null },
    });
    expect(await taskOf(task.id)).toMatchObject({
      doneAt: null,
      dueAt: at("2026-12-15T13:30"),
      note: "Call back asked for on the website form: by 13:30 on Tue 15 Dec.\nPhone: +260 97 555 0131",
    });
  });

  it("changes nothing once a rep has made the call", async () => {
    const { token, task } = await book("97 555 0132");
    await org.db.task.update({ where: { id: task.id }, data: { doneAt: NOW } });

    for (const r of [
      await cancelCallback(token, page()),
      await restoreCallback(token, page()),
      await saveCallbackNote(token, { note: "Later please" }, page()),
      await changeCallback(token, { contactName: "Mutale", phone: "96 555 0132" }, page()),
    ]) {
      expect(r).toMatchObject({ ok: false, code: "CONFLICT", message: expect.stringContaining("already called") });
    }
    expect((await taskOf(task.id)).note).toBe(task.note);
  });
});

describe("the confirmation's token", () => {
  it("expires after seven days", async () => {
    const { token } = await book("97 555 0140");
    const late = new Date(NOW.getTime() + (CALLBACK_TOKEN_SECONDS + 60) * 1000);

    expect(await cancelCallback(token, page({ now: late }))).toMatchObject({
      ok: false,
      code: "EXPIRED",
    });
  });

  it("refuses a token signed with another key, or none at all", async () => {
    const { token, task } = await book("97 555 0141");

    expect(await cancelCallback(token, page({ secret: "another-secret-0123456789abcdef" }))).toMatchObject({
      ok: false,
      code: "EXPIRED",
    });
    expect(await cancelCallback("not a token at all", page())).toMatchObject({ code: "EXPIRED" });
    expect(await cancelCallback(undefined, page())).toMatchObject({ code: "EXPIRED" });
    expect((await taskOf(task.id)).doneAt).toBeNull();
  });

  it("cannot reach another organisation's call, or a call a rep booked", async () => {
    const { task, lead } = await book("97 555 0142");
    const expires = seconds(NOW) + 3600;
    const elsewhere = signCallbackToken(
      { organisationId: school.id, leadId: lead.id, taskId: task.id, expires },
      SECRET,
    );
    expect(await cancelCallback(elsewhere, page())).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect((await taskOf(task.id)).doneAt).toBeNull();

    const theirs = await org.db.lead.create({
      data: { company: `${TAG} Ndola Bakers`, contactName: "Esther Lungu", ownerId: rep.id, status: "NEW" },
    });
    const repCall = await createTask(
      rep,
      { type: "lead", id: theirs.id },
      { title: "Ring about the quote", kind: "CALL", dueDate: "2026-12-16", dueTime: "09:00" },
    );
    const forged = signCallbackToken(
      { organisationId: org.id, leadId: theirs.id, taskId: repCall.id, expires },
      SECRET,
    );
    expect(await cancelCallback(forged, page())).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect((await taskOf(repCall.id)).doneAt).toBeNull();
  });

  it("changes nothing in a read-only organisation", async () => {
    const token = signCallbackToken(
      { organisationId: readOnly.id, leadId: null, taskId: "none", expires: seconds(NOW) + 3600 },
      SECRET,
    );

    expect(await cancelCallback(token, page())).toEqual({
      ok: false,
      code: "FORBIDDEN",
      message: FORM_CLOSED_MESSAGE,
    });
  });

  it("slows down one visitor who changes too often", async () => {
    const { token } = await book("97 555 0143");
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });

    await saveCallbackNote(token, { note: "One" }, page({ limiter }));
    expect(await saveCallbackNote(token, { note: "Two" }, page({ limiter }))).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
    });
  });
});

describe("getEnquiryView", () => {
  it("shows the connected WhatsApp number, the response time and the organisation's words", async () => {
    await db.organisation.update({ where: { id: org.id }, data: { inboxResponseMinutes: 120 } });
    try {
      await org.db.channelConnection.create({
        data: {
          provider: "WHATSAPP",
          externalAccountId: `${TAG}-waba-off`,
          status: "DISCONNECTED",
          phoneNumberId: `${TAG}-pn-off`,
          displayPhoneNumber: "+260 97 000 0001",
        },
      });
      await org.db.channelConnection.create({
        data: { provider: "WHATSAPP", externalAccountId: `${TAG}-waba-capture` },
      });
      const before = await getEnquiryView({ id: org.id, access: "FULL" }, { platform: false, now: NOW });
      expect(before.whatsapp).toBeNull();

      await org.db.channelConnection.create({
        data: {
          provider: "WHATSAPP",
          externalAccountId: `${TAG}-waba-on`,
          phoneNumberId: `${TAG}-pn-on`,
          displayPhoneNumber: "+260 97 1234567",
        },
      });
      const view = await getEnquiryView({ id: org.id, access: "FULL" }, { platform: false, now: NOW });
      expect(view).toMatchObject({
        name: `${TAG} Luangwa Networks`,
        platform: false,
        closed: false,
        whatsapp: "+260971234567",
        responseMinutes: 120,
        hours: { openHour: 8, closeHour: 17, weekends: false },
        timeZone: "Africa/Lusaka",
        now: NOW.toISOString(),
        words: { title: "Talk to our team", company: "Company (optional)", grades: false },
      });
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { inboxResponseMinutes: 60 } });
    }
  });

  it("asks a school about admissions and the grade, with no company field", async () => {
    const view = await getEnquiryView({ id: school.id, access: "FULL" }, { platform: false });

    expect(view.words).toMatchObject({
      title: "Ask about admissions",
      company: null,
      grades: true,
      consent: "news and open day invitations",
    });
  });

  it("is closed when the form is off or the organisation is read-only", async () => {
    expect((await getEnquiryView({ id: off.id, access: "FULL" }, { platform: false })).closed).toBe(true);
    expect(
      (await getEnquiryView({ id: org.id, access: "READ_ONLY" }, { platform: false })).closed,
    ).toBe(true);
  });

  it("is BalloCRM's own form without an organisation", async () => {
    expect(
      (await getEnquiryView({ id: org.id, access: "FULL" }, { platform: true })).name,
    ).toBe("BalloCRM");
    expect(await getEnquiryView(null, { platform: true, now: NOW })).toMatchObject({
      name: "BalloCRM",
      platform: true,
      closed: false,
      whatsapp: null,
      words: { title: "Talk to our team" },
    });
  });
});
