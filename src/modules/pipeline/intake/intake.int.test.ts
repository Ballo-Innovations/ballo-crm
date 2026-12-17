import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { db } from "@/lib/db";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createLeadFromApi, ingestLead, submitWebsiteEnquiry } from "./handler";
import { createRateLimiter } from "./service";

// E9-09 lead intake against a real database. Builds its own users, account and contact under a
// unique tag (CI's database is empty) and removes them afterwards.
const TAG = `in${Date.now().toString(36)}`;
const AT = new Date("2026-12-01T08:30:00.000Z");
// A phone no other run uses.
const SMS_PHONE = `+26097${String(Date.now()).slice(-7)}`;
let org: TestOrg;
let owner: SessionUser;
let rep: SessionUser;
let readonly: SessionUser;
let accountId: string;
let contactId: string;

const leadsByEmail = (email: string) => org.db.lead.findMany({ where: { email } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "REP");
  rep = await org.user("rep", "REP");
  readonly = await org.user("ro", "READONLY");
  const account = await org.db.account.create({
    data: {
      name: `${TAG} Chongwe Millers`,
      sector: "RETAIL",
      ownerId: owner.id,
      website: `https://www.${TAG}-millers.zm/`,
    },
  });
  accountId = account.id;
  const contact = await org.db.contact.create({
    data: {
      accountId,
      firstName: "Mary",
      lastName: "Zulu",
      email: `mary@${TAG}-millers.zm`,
    },
  });
  contactId = contact.id;
});

afterAll(async () => {
  await org.remove();
  await db.$disconnect();
});

describe("ingestLead", () => {
  it("creates a NEW lead with its channel, reference, raw intake and an audit row", async () => {
    const email = `ruth@${TAG}-kafue.co.zm`;
    const out = await ingestLead(
      {
        channel: "EMAIL",
        channelRef: `${TAG}-msg-1`,
        from: `Ruth Phiri <${email}>`,
        message: "Please quote 50 Mbps fibre for our supermarket.",
        raw: { subject: "Fibre quote" },
      },
      { actor: null, organisationId: org.id, now: AT },
    );

    expect(out.kind).toBe("CREATED");
    const lead = await org.db.lead.findUniqueOrThrow({
      where: { id: out.kind === "CREATED" ? out.leadId : "" },
    });
    expect(lead).toMatchObject({
      status: "NEW",
      channel: "EMAIL",
      channelRef: `${TAG}-msg-1`,
      email,
      contactName: "Ruth Phiri",
      sector: "RETAIL",
      ownerId: null,
      intake: { subject: "Fibre quote" },
    });
    expect(lead.notes).toContain("Please quote 50 Mbps fibre");
    const audit = await org.db.auditLog.findFirst({ where: { entity: "Lead", entityId: lead.id } });
    expect(audit).toMatchObject({ action: "CREATE", actorId: null });
  });

  it("does not create a second lead when the same item arrives again", async () => {
    const input = {
      channel: "SMS" as const,
      channelRef: `${TAG}-sms-1`,
      phone: SMS_PHONE,
      message: `${TAG} interested`,
    };
    const first = await ingestLead(input, { actor: null, organisationId: org.id, now: AT });
    const again = await ingestLead(input, { actor: null, organisationId: org.id, now: AT });

    expect(first.kind).toBe("CREATED");
    expect(again).toEqual({
      kind: "DUPLICATE",
      leadId: first.kind === "CREATED" ? first.leadId : "",
    });
    expect(await org.db.lead.count({ where: { channel: "SMS", channelRef: `${TAG}-sms-1` } })).toBe(
      1,
    );
  });

  it("adds to the open lead from the same person instead of making another", async () => {
    const email = `peter@${TAG}-solar.zm`;
    const a = await ingestLead(
      {
        channel: "WEB_FORM",
        company: `${TAG} Solar`,
        contactName: "Peter",
        email,
        message: "First",
      },
      { actor: null, organisationId: org.id, now: AT },
    );
    const b = await ingestLead(
      { channel: "EMAIL", from: email, message: "Second", channelRef: `${TAG}-msg-2` },
      { actor: null, organisationId: org.id, now: AT },
    );

    expect(a.kind).toBe("CREATED");
    expect(b).toEqual({ kind: "MERGED", leadId: a.kind === "CREATED" ? a.leadId : "" });
    const rows = await leadsByEmail(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.notes).toMatch(/First[\s\S]*Second/);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Lead", entityId: rows[0]!.id, action: "UPDATE" },
    });
    expect(audit).not.toBeNull();
  });

  it("starts a new lead when the person's earlier lead is already converted", async () => {
    const email = `lucy@${TAG}-agro.zm`;
    await org.db.lead.create({
      data: { company: `${TAG} Agro`, contactName: "Lucy", email, status: "CONVERTED" },
    });
    const out = await ingestLead(
      { channel: "WEB_FORM", company: `${TAG} Agro`, email },
      { actor: null, organisationId: org.id, now: AT },
    );
    expect(out.kind).toBe("CREATED");
    expect(await leadsByEmail(email)).toHaveLength(2);
  });

  it("logs a message from an existing contact on their account, not as a lead", async () => {
    const out = await ingestLead(
      {
        channel: "WEB_FORM",
        company: "Anything",
        email: `MARY@${TAG}-millers.zm`,
        message: "Upgrade?",
      },
      { actor: null, organisationId: org.id, now: AT },
    );

    expect(out).toMatchObject({ kind: "EXISTING_CONTACT", accountId, contactId });
    expect(await leadsByEmail(`mary@${TAG}-millers.zm`)).toHaveLength(0);
    const event = await org.db.engagementEvent.findFirstOrThrow({
      where: { accountId, contactId, type: "NOTE" },
    });
    expect(event.title).toBe("Website form enquiry");
    expect(event.body).toBe("Upgrade?");
  });

  it("gives a lead from a known company's domain to that account's owner", async () => {
    const out = await ingestLead(
      { channel: "EMAIL", from: `new.person@${TAG}-millers.zm`, channelRef: `${TAG}-msg-3` },
      { actor: null, organisationId: org.id, now: AT },
    );
    expect(out.kind).toBe("CREATED");
    const lead = await org.db.lead.findFirstOrThrow({
      where: { email: `new.person@${TAG}-millers.zm` },
    });
    expect(lead.ownerId).toBe(owner.id);
  });

  it("tells the owner a routed lead is theirs (bell)", async () => {
    const out = await ingestLead(
      { channel: "EMAIL", from: `bell.person@${TAG}-millers.zm`, channelRef: `${TAG}-msg-bell` },
      { actor: null, organisationId: org.id, now: AT },
    );
    expect(out.kind).toBe("CREATED");
    const note = await org.db.notification.findFirst({
      where: {
        userId: owner.id,
        kind: "LEAD_ASSIGNED",
        href: `/leads?open=${out.kind === "CREATED" ? out.leadId : ""}`,
      },
    });
    expect(note?.body).toBe("It came in through email and was routed to you.");
  });

  it("refuses an item with no email or phone, and writes nothing", async () => {
    const before = await org.db.lead.count();
    const out = await ingestLead(
      { channel: "API", company: `${TAG} Ghost` },
      { actor: null, organisationId: org.id, now: AT },
    );
    expect(out).toEqual({ kind: "REJECTED", reason: "NO_CONTACT" });
    expect(await org.db.lead.count()).toBe(before);
  });
});

describe("submitWebsiteEnquiry", () => {
  const form = (over: Record<string, string> = {}) => ({
    company: `${TAG} Mwanza Hardware`,
    contactName: "Grace Mwanza",
    email: `grace@${TAG}-hardware.zm`,
    phone: "0977 555 123",
    message: "Need internet for 4 shops",
    website: "",
    ...over,
  });

  it("turns a website form into a WEB_FORM lead", async () => {
    const r = await submitWebsiteEnquiry(form(), {
      clientKey: `${TAG}-ip1`,
      organisationSlug: org.slug,
      now: AT,
    });
    expect(r).toMatchObject({
      ok: true,
      receipt: { path: "email", email: `grace@${TAG}-hardware.zm` },
    });
    const lead = await org.db.lead.findFirstOrThrow({
      where: { email: `grace@${TAG}-hardware.zm` },
    });
    expect(lead).toMatchObject({
      channel: "WEB_FORM",
      company: `${TAG} Mwanza Hardware`,
      phone: "+260977555123",
    });
  });

  it("answers a filled honeypot like a success and stores nothing", async () => {
    const r = await submitWebsiteEnquiry(
      form({ email: `bot@${TAG}-spam.zm`, website: "http://spam" }),
      {
        clientKey: `${TAG}-ip2`,
        organisationSlug: org.slug,
        now: AT,
      },
    );
    expect(r).toMatchObject({ ok: true, receipt: { path: "email" } });
    expect(await leadsByEmail(`bot@${TAG}-spam.zm`)).toHaveLength(0);
  });

  it("gives one plain message per bad field", async () => {
    // The company is optional since the page review (option C): only what is wrong is named.
    const r = await submitWebsiteEnquiry(
      form({ company: "", contactName: "", email: "nope", phone: "12" }),
      {
        clientKey: `${TAG}-ip3`,
        organisationSlug: org.slug,
        now: AT,
      },
    );
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fields).toEqual({
      contactName: "Enter your name.",
      email: "Enter an email like name@company.co.zm.",
      phone: "Enter a phone number like 97 555 0142.",
    });
  });

  it("slows down one sender who submits too often", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const key = `${TAG}-ip4`;
    await submitWebsiteEnquiry(form({ email: `a@${TAG}-rl.zm` }), {
      clientKey: key,
      organisationSlug: org.slug,
      now: AT,
      limiter,
    });
    const r = await submitWebsiteEnquiry(form({ email: `b@${TAG}-rl.zm` }), {
      clientKey: key,
      organisationSlug: org.slug,
      now: AT,
      limiter,
    });
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(await leadsByEmail(`b@${TAG}-rl.zm`)).toHaveLength(0);
  });
});

describe("createLeadFromApi", () => {
  it("creates an API lead owned by the rep whose key made it, audited as that rep", async () => {
    const out = await createLeadFromApi(rep, {
      company: `${TAG} Ndola Logistics`,
      contactName: "Ben",
      email: `ben@${TAG}-ndola.zm`,
      externalId: "crm-42",
    });
    expect(out).toMatchObject({ kind: "CREATED" });
    const lead = await org.db.lead.findFirstOrThrow({ where: { email: `ben@${TAG}-ndola.zm` } });
    expect(lead).toMatchObject({ channel: "API", channelRef: "crm-42", ownerId: rep.id });
    const audit = await org.db.auditLog.findFirst({ where: { entity: "Lead", entityId: lead.id } });
    expect(audit?.actorId).toBe(rep.id);
  });

  it("accepts a website backend posting as the web form channel", async () => {
    await createLeadFromApi(rep, {
      channel: "WEB_FORM",
      company: `${TAG} Kitwe Bakers`,
      email: `info@${TAG}-kitwe.zm`,
    });
    const lead = await org.db.lead.findFirstOrThrow({ where: { email: `info@${TAG}-kitwe.zm` } });
    expect(lead.channel).toBe("WEB_FORM");
  });

  it("refuses a role that cannot edit records", async () => {
    const err = await createLeadFromApi(readonly, { company: "X", email: "x@y.zm" }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe("FORBIDDEN");
  });

  it("refuses a body with no way to contact them as a validation error", async () => {
    const err = await createLeadFromApi(rep, { company: `${TAG} Nobody` }).catch((e) => e);
    expect((err as AppError).code).toBe("VALIDATION");
  });
});

describe("the leads list by channel", () => {
  it("lists only the leads that came in through the chosen channel", async () => {
    const { listLeads } = await import("../queries");
    const { parseLeadListParams } = await import("../service");
    const admin = { ...owner, role: "ADMIN" as const };
    const sms = await listLeads(admin, parseLeadListParams({ channel: "SMS", pageSize: "100" }));
    const all = await listLeads(admin, parseLeadListParams({ q: TAG, pageSize: "100" }));
    expect(all.rows.some((r) => r.channel === "WEB_FORM")).toBe(true);
    const web = await listLeads(
      admin,
      parseLeadListParams({ channel: "WEB_FORM", q: TAG, pageSize: "100" }),
    );
    expect(web.rows.length).toBeGreaterThan(0);
    expect(web.rows.every((r) => r.channel === "WEB_FORM")).toBe(true);
    expect(sms.rows.every((r) => r.channel === "SMS")).toBe(true);
  });
});
