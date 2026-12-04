import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { eraseAccount, erasePerson, exportAccount, exportPerson } from "@/modules/cims/mutations";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { sendMessage } from "@/modules/messages/mutations";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  addDoNotContact,
  applyRetention,
  importDoNotContact,
  removeDoNotContact,
  setRetention,
} from "./mutations";
import { getRetention, listDoNotContact } from "./queries";
import { recordOptOut } from "./store";

// E13-46 against a real database: the do-not-contact check in ingestLead, opt-out replies with
// one confirmation, the send guard, admin add/import/remove (audited), retention (twice deletes
// nothing more), lawful basis and provenance, export and erase of lead data.
const TAG = `dnc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const rnd = () => Math.floor(1_000_000 + Math.random() * 8_999_999);

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};

function fakeService() {
  const calls: HttpRequest[] = [];
  let n = 0;
  const http: HttpClient = async (req) => {
    calls.push(req);
    n += 1;
    const id = `${TAG}-${n}`;
    const path = new URL(req.url).pathname;
    if (path === "/email/send") return { status: 200, body: { messageId: id } };
    return { status: 200, body: { id, status: "QUEUED" } };
  };
  return { http, calls, deps: { config, http } };
}

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
});

afterAll(async () => {
  await org.db.doNotContact.deleteMany({});
  await org.db.leadMessage.deleteMany({});
  await org.db.leadEvidence.deleteMany({});
  await org.db.leadIdentity.deleteMany({});
  await org.remove();
});

describe("the do-not-contact check in ingestLead", () => {
  it("makes no lead for a listed email, phone, domain or channel id, and says SUPPRESSED", async () => {
    const phone = `+26097${rnd()}`;
    await org.db.doNotContact.createMany({
      data: [
        { kind: "EMAIL", value: `ruth@${TAG}.example` },
        { kind: "PHONE", value: phone },
        { kind: "DOMAIN", value: `blocked-${TAG}.example` },
        { kind: "CHANNEL_ID", value: `psid-${TAG}` },
      ],
    });
    const run = (item: Parameters<typeof ingestLead>[0]) =>
      ingestLead(item, { actor: null, organisationId: org.id, now: AT });
    const outs = [
      await run({ channel: "EMAIL", from: `Ruth@${TAG}.example`, message: "Quote please" }),
      await run({ channel: "SMS", phone, message: "Fibre?" }),
      await run({ channel: "EMAIL", from: `ceo@mail.blocked-${TAG}.example`, message: "Hi" }),
      await run({
        channel: "FACEBOOK",
        contactName: "Grace",
        phone: `+26096${rnd()}`,
        identities: [{ kind: "MESSENGER", value: `PSID-${TAG}` }],
        message: "Hello",
      }),
    ];
    expect(outs.map((o) => o.kind)).toEqual([
      "SUPPRESSED",
      "SUPPRESSED",
      "SUPPRESSED",
      "SUPPRESSED",
    ]);
    expect(await org.db.lead.count()).toBe(0);
  });
});

describe("opt-out replies", () => {
  it("a STOP lists the sender, sends one confirmation, and a second STOP sends nothing", async () => {
    const phone = `+26097${rnd()}`;
    const svc = fakeService();
    const item = { channel: "SMS" as const, phone, message: "STOP" };
    const first = await ingestLead(item, {
      actor: null,
      organisationId: org.id,
      now: AT,
      sendDeps: svc.deps,
    });
    expect(first).toEqual({ kind: "SUPPRESSED", reason: "OPTED_OUT" });
    const row = await org.db.doNotContact.findFirst({ where: { kind: "PHONE", value: phone } });
    expect(row?.origin).toBe("STOP_REPLY");
    expect(svc.calls).toHaveLength(1);
    const again = await ingestLead(
      { ...item, message: "Leka" },
      { actor: null, organisationId: org.id, now: AT, sendDeps: svc.deps },
    );
    expect(again).toEqual({ kind: "SUPPRESSED", reason: "DO_NOT_CONTACT" });
    expect(svc.calls).toHaveLength(1);
    expect(
      await recordOptOut(org.db, org.id, { channel: "SMS", address: phone, phone }, svc.deps),
    ).toEqual({ added: 0, confirmed: false });
    expect(svc.calls).toHaveLength(1);
    expect(await org.db.lead.count({ where: { phone } })).toBe(0);
  });

  it("a Nyanja opt-out by email confirms by email", async () => {
    const svc = fakeService();
    const email = `opt-${TAG}@nyanja.example`;
    const out = await ingestLead(
      { channel: "EMAIL", from: email, message: "Siyani chonde" },
      { actor: null, organisationId: org.id, now: AT, sendDeps: svc.deps },
    );
    expect(out.kind).toBe("SUPPRESSED");
    expect(svc.calls).toHaveLength(1);
    expect(new URL(svc.calls[0]!.url).pathname).toBe("/email/send");
  });

  it("reps cannot message a listed contact from the CRM", async () => {
    const phone = `+26097${rnd()}`;
    const account = await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    });
    const contact = await org.db.contact.create({
      data: { accountId: account.id, firstName: "Ruth", lastName: "Banda", phone },
    });
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: phone } });
    const svc = fakeService();
    const err = await caught(
      sendMessage(rep, { contactId: contact.id, channel: "sms", body: "Hello" }, svc.deps),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(svc.calls).toHaveLength(0);
  });
});

describe("admin add, import and remove", () => {
  it("adds, refuses a repeat, imports, lists and removes, each audited without the value", async () => {
    const added = await addDoNotContact(admin, {
      kind: "EMAIL",
      value: ` Admin-${TAG}@Example.com `,
      reason: "Asked by phone",
    });
    expect(added.value).toBe(`admin-${TAG}@example.com`);
    expect((await caught(addDoNotContact(admin, { kind: "EMAIL", value: added.value }))).code).toBe(
      "CONFLICT",
    );
    expect((await caught(addDoNotContact(admin, { kind: "PHONE", value: "abc" }))).code).toBe(
      "VALIDATION",
    );
    const imported = await importDoNotContact(admin, {
      text: `admin-${TAG}@example.com\nimp-${TAG}.example\nnonsense here`,
    });
    expect(imported).toMatchObject({ added: 1, alreadyListed: 1 });
    expect(imported.problems).toHaveLength(1);
    const list = await listDoNotContact(admin);
    expect(list.some((r) => r.value === `imp-${TAG}.example` && r.origin === "IMPORT")).toBe(true);
    await removeDoNotContact(admin, { id: added.id });
    expect(await org.db.doNotContact.count({ where: { id: added.id } })).toBe(0);
    const audits = await org.db.auditLog.findMany({ where: { entity: "DoNotContact" } });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["CREATE", "DELETE"]));
    expect(JSON.stringify(audits)).not.toContain(`admin-${TAG}`);
  });

  it("is for admins only", async () => {
    expect((await caught(addDoNotContact(rep, { kind: "EMAIL", value: "a@b.example" }))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(importDoNotContact(rep, { text: "a@b.example" }))).code).toBe("FORBIDDEN");
    expect((await caught(removeDoNotContact(rep, { id: "x" }))).code).toBe("FORBIDDEN");
    expect((await caught(listDoNotContact(rep))).code).toBe("FORBIDDEN");
    expect((await caught(setRetention(rep, {}))).code).toBe("FORBIDDEN");
  });
});

describe("lawful basis and provenance", () => {
  it("a new inbound lead records ASKED_US and where its email came from", async () => {
    const email = `new-${TAG}@lead.example`;
    const out = await ingestLead(
      { channel: "WEB_FORM", contactName: "Mwila Tembo", company: `${TAG} Co`, email },
      { actor: null, organisationId: org.id, now: AT },
    );
    const lead = await org.db.lead.findUniqueOrThrow({
      where: { id: "leadId" in out ? out.leadId : "" },
    });
    expect(lead.lawfulBasis).toBe("ASKED_US");
    expect(lead.enrichment).toMatchObject({
      email: { value: email, source: "WEB_FORM:web-form", at: AT.toISOString() },
      contactName: { value: "Mwila Tembo" },
    });
  });
});

describe("retention", () => {
  it("keeps 90 days by default, an admin can change it within limits", async () => {
    expect((await getRetention(admin)).every((r) => r.days === 90)).toBe(true);
    expect(
      (
        await caught(
          setRetention(admin, {
            REJECTED_LEADS: 5,
            RAW_INTAKE: 90,
            REJECTED_MESSAGES: 90,
            PAGE_TEXT: 90,
          }),
        )
      ).code,
    ).toBe("VALIDATION");
    await setRetention(admin, {
      REJECTED_LEADS: "60",
      RAW_INTAKE: "90",
      REJECTED_MESSAGES: "90",
      PAGE_TEXT: "30",
    });
    const r = await getRetention(admin);
    expect(r.find((x) => x.kind === "REJECTED_LEADS")?.days).toBe(60);
    expect(r.find((x) => x.kind === "PAGE_TEXT")?.days).toBe(30);
  });

  it("deletes what is past its period, keeps the rest, and a second run deletes nothing more", async () => {
    const now = new Date(AT.getTime() + 400 * DAY);
    const old = new Date(now.getTime() - 100 * DAY);
    const recent = new Date(now.getTime() - 10 * DAY);
    const oldRejected = await org.db.lead.create({
      data: {
        company: `${TAG} Old`,
        contactName: "X",
        status: "REJECTED",
        updatedAt: old,
        createdAt: old,
      },
    });
    await org.db.leadMessage.create({
      data: { leadId: oldRejected.id, channel: "SMS", direction: "IN", body: "hi", sentAt: old },
    });
    const newRejected = await org.db.lead.create({
      data: {
        company: `${TAG} New`,
        contactName: "Y",
        status: "REJECTED",
        createdAt: recent,
        updatedAt: recent,
      },
    });
    await org.db.leadMessage.create({
      data: {
        leadId: newRejected.id,
        channel: "SMS",
        direction: "IN",
        body: "old msg",
        sentAt: old,
      },
    });
    const working = await org.db.lead.create({
      data: {
        company: `${TAG} Working`,
        contactName: "Z",
        status: "NEW",
        createdAt: old,
        intake: { raw: true },
      },
    });
    const fresh = await org.db.lead.create({
      data: {
        company: `${TAG} Fresh`,
        contactName: "W",
        status: "NEW",
        createdAt: recent,
        intake: { raw: true },
      },
    });
    await org.db.integrationLog.createMany({
      data: [
        { adapter: "WEB", direction: "OUT", status: "OK", payload: { url: "x" }, at: old },
        { adapter: "WEB", direction: "OUT", status: "OK", payload: { url: "y" }, at: recent },
        { adapter: "SMS", direction: "OUT", status: "OK", payload: {}, at: old },
      ],
    });
    const first = await applyRetention(org.id, now);
    expect(first.REJECTED_LEADS).toBeGreaterThanOrEqual(1);
    expect(first.REJECTED_MESSAGES).toBeGreaterThanOrEqual(2);
    expect(first.RAW_INTAKE).toBeGreaterThanOrEqual(1);
    expect(first.PAGE_TEXT).toBeGreaterThanOrEqual(1);
    expect(await org.db.lead.count({ where: { id: oldRejected.id } })).toBe(0);
    expect(await org.db.lead.count({ where: { id: newRejected.id } })).toBe(1);
    expect(await org.db.leadMessage.count({ where: { leadId: newRejected.id } })).toBe(0);
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: working.id } })).intake).toBeNull();
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: fresh.id } })).intake).toEqual({
      raw: true,
    });
    expect(await org.db.integrationLog.count({ where: { adapter: "WEB" } })).toBe(1);
    expect(await org.db.integrationLog.count({ where: { adapter: "SMS" } })).toBeGreaterThanOrEqual(
      1,
    );
    const second = await applyRetention(org.id, now);
    expect(second).toMatchObject({
      REJECTED_LEADS: 0,
      REJECTED_MESSAGES: 0,
      RAW_INTAKE: 0,
      PAGE_TEXT: 0,
    });
  });
});

describe("export and erase of lead data", () => {
  it("exports an account's leads with evidence and messages; erase deletes suggested and rejected leads and strips the rest", async () => {
    const email = `chanda-${TAG}@zed.example`;
    const account = await org.db.account.create({
      data: { name: `${TAG} Zed Mills`, sector: "RETAIL", ownerId: rep.id },
    });
    await org.db.contact.create({
      data: { accountId: account.id, firstName: "Chanda", lastName: "Mumba", email },
    });
    const suggested = await org.db.lead.create({
      data: { company: `${TAG} Zed`, contactName: "Chanda Mumba", email, status: "SUGGESTED" },
    });
    const rejected = await org.db.lead.create({
      data: {
        company: `${TAG} Zed`,
        contactName: "Chanda Mumba",
        accountId: account.id,
        status: "REJECTED",
      },
    });
    const working = await org.db.lead.create({
      data: {
        company: `${TAG} Zed`,
        contactName: "Chanda Mumba",
        email,
        status: "QUALIFIED",
        intake: { from: email },
        enrichment: {
          decisionMakers: { value: [{ name: "Chanda Mumba" }], at: "t" },
          sector: { value: "RETAIL", at: "t" },
        },
      },
    });
    await org.db.leadMessage.createMany({
      data: [
        { leadId: suggested.id, channel: "EMAIL", direction: "IN", body: "Quote" },
        { leadId: working.id, channel: "EMAIL", direction: "IN", body: "Call me" },
      ],
    });
    await org.db.leadEvidence.createMany({
      data: [
        { leadId: working.id, snippet: "Chanda Mumba, Finance Director", kind: "PAGE" },
        { leadId: working.id, snippet: "Zed Mills opens a new plant", kind: "ARTICLE" },
      ],
    });

    const bundle = await exportAccount(admin, account.id);
    const ids = bundle.leads.map((l) => l.id);
    expect(ids).toEqual(expect.arrayContaining([suggested.id, rejected.id, working.id]));
    const w = bundle.leads.find((l) => l.id === working.id) as {
      evidence: unknown[];
      messages: unknown[];
    };
    expect(w.evidence).toHaveLength(2);
    expect(w.messages).toHaveLength(1);
    expect((await exportPerson(admin, { email })).leads.length).toBeGreaterThanOrEqual(2);

    expect(await eraseAccount(admin, account.id)).toEqual({ contactsErased: 1, filesDeleted: 0 });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Account", entityId: account.id, action: "ERASE" },
    });
    expect(audit?.after).toMatchObject({ leadsDeleted: 2, leadsErased: 1 });
    expect(await org.db.lead.count({ where: { id: { in: [suggested.id, rejected.id] } } })).toBe(0);
    const after = await org.db.lead.findUniqueOrThrow({
      where: { id: working.id },
      include: { evidence: true, messages: true },
    });
    expect(after).toMatchObject({ contactName: "Erased", email: null, phone: null, intake: null });
    expect(after.enrichment).toEqual({ sector: { value: "RETAIL", at: "t" } });
    expect(after.messages).toHaveLength(0);
    expect(after.evidence.map((e) => e.snippet)).toEqual(["Zed Mills opens a new plant"]);
  });

  it("erases a person who is only a lead, by phone", async () => {
    const phone = `+26097${rnd()}`;
    const lead = await org.db.lead.create({
      data: { company: `${TAG} Solo`, contactName: "Bwalya", phone, status: "SUGGESTED" },
    });
    const r = await erasePerson(admin, { phone: phone.replace("+260", "0") });
    expect(r.leadsDeleted).toBe(1);
    expect(await org.db.lead.count({ where: { id: lead.id } })).toBe(0);
    expect((await caught(erasePerson(admin, {}))).code).toBe("VALIDATION");
    expect((await caught(erasePerson(rep, { phone }))).code).toBe("FORBIDDEN");
    const audit = await org.db.auditLog.findFirst({ where: { entity: "Lead", action: "ERASE" } });
    expect(JSON.stringify(audit)).not.toContain(phone);
  });
});

it("stores the organisation's periods on the organisation", async () => {
  const row = await platformDb.organisation.findUniqueOrThrow({
    where: { id: org.id },
    select: { leadRetention: true },
  });
  expect(row.leadRetention).toMatchObject({ REJECTED_LEADS: 60 });
});
