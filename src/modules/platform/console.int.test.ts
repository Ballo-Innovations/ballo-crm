import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { userFromApiKey } from "@/lib/api-auth";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { organisationAccessFor, organisationIdForSlug } from "@/lib/organisation";
import { createApiKey } from "@/modules/cims/mutations";
import { listAudit } from "@/modules/cims/queries";
import { parseAuditParams } from "@/modules/cims/service";
import { handleInboundEmail } from "@/modules/integrations/email-inbound/handler";
import { signPayload } from "@/modules/integrations/email-inbound/service";
import { prismaLogWriter } from "@/modules/integrations/log";
import { signWebhookBody } from "@/modules/integrations/service";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { organisationIdForMessage, prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { listMyOrganisations } from "@/modules/organisations/queries";
import { submitWebsiteEnquiry } from "@/modules/pipeline/intake/handler";
import { createLead } from "@/modules/pipeline/mutations";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runConsoleCommand } from "./mutations";
import { isPlatformAdmin, listOrganisations } from "./queries";

// E12-14 against a real database: the platform console lists every organisation, suspends,
// reactivates, re-plans and re-dates one; every command is audited in the affected organisation
// with the platform admin as actor; a suspended organisation is refused by every way in; and
// nobody without `platformAdmin` can read or do any of it.

const TAG = `pc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY_MS = 86_400_000;
const SECRET = `${TAG}-secret`;
const MESSAGE_ID = `sms_${TAG}`;
const CONTACT_EMAIL = `${TAG}.ruth@kafue.example`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let home: TestOrg; // the platform admin's own organisation
let customer: TestOrg; // the organisation the console acts on
let staff: SessionUser; // platform admin
let customerAdmin: SessionUser;
let customerRep: SessionUser;
let apiKey: string;

const row = async (org: TestOrg) => (await listOrganisations(staff)).find((o) => o.id === org.id)!;
const saved = (org: TestOrg) => db.organisation.findUniqueOrThrow({ where: { id: org.id } });
const audit = (org: TestOrg) =>
  org.db.auditLog.findMany({
    where: { entity: "Organisation", entityId: org.id },
    orderBy: [{ at: "asc" }, { id: "asc" }],
  });

const leadInput = (n: string) => ({
  company: `${TAG} Lead ${n}`,
  contactName: "Ruth Phiri",
  email: `${n}@${TAG}.example`,
  phone: "",
  sector: "RETAIL",
  source: "Website",
  status: "NEW",
  notes: "",
});

beforeAll(async () => {
  home = await createTestOrg(`${TAG}h`);
  customer = await createTestOrg(`${TAG}c`, `${TAG} Kafue Foods`);
  staff = await home.user("staff", "REP");
  await db.user.update({ where: { id: staff.id }, data: { platformAdmin: true } });
  customerAdmin = await customer.user("admin", "ADMIN");
  customerRep = await customer.user("rep", "REP");
  const account = await customer.db.account.create({
    data: { name: `${TAG} Account`, sector: "RETAIL", ownerId: customerRep.id },
  });
  await customer.db.contact.create({
    data: { accountId: account.id, firstName: "Ruth", lastName: "Phiri", email: CONTACT_EMAIL },
  });
  await customer.db.engagementEvent.create({
    data: {
      accountId: account.id,
      type: "SMS",
      title: "SMS sent",
      meta: { messageId: MESSAGE_ID, status: "QUEUED" },
    },
  });
  apiKey = (await createApiKey(customerAdmin, { name: "ERP sync" })).key;
}, 180_000);

beforeEach(async () => {
  await db.organisation.update({
    where: { id: customer.id },
    data: {
      status: "TRIALING",
      plan: "GROWTH",
      suspendedFrom: null,
      trialEndsAt: new Date(Date.now() + 5 * DAY_MS),
    },
  });
  await customer.db.auditLog.deleteMany({ where: { entity: "Organisation" } });
});

afterAll(async () => {
  await customer?.remove();
  await home?.remove();
  await db.$disconnect();
});

describe("who may use the console", () => {
  it("knows a platform admin from the database, not from a role", async () => {
    expect(await isPlatformAdmin(staff.id)).toBe(true);
    expect(await isPlatformAdmin(customerAdmin.id)).toBe(false);
    expect(await isPlatformAdmin(null)).toBe(false);
    expect(await isPlatformAdmin(`${TAG}-nobody`)).toBe(false);
  });

  it("is NOT_FOUND for an organisation's admin, a rep and someone signed out", async () => {
    for (const actor of [customerAdmin, customerRep, null]) {
      expect((await caught(listOrganisations(actor))).code).toBe("NOT_FOUND");
      const command = runConsoleCommand(actor, customer.id, { action: "suspend" });
      expect((await caught(command)).code).toBe("NOT_FOUND");
    }
    expect((await saved(customer)).status).toBe("TRIALING");
    expect(await audit(customer)).toHaveLength(0);
  });

  it("stops the moment the flag is taken away", async () => {
    await db.user.update({ where: { id: staff.id }, data: { platformAdmin: false } });
    try {
      expect((await caught(listOrganisations(staff))).code).toBe("NOT_FOUND");
    } finally {
      await db.user.update({ where: { id: staff.id }, data: { platformAdmin: true } });
    }
  });
});

describe("the list", () => {
  it("shows every organisation with plan, status, trial end, active members and created date", async () => {
    const all = await listOrganisations(staff);
    expect(all.length).toBe(await db.organisation.count());
    const mine = all.find((o) => o.id === customer.id)!;
    const org = await saved(customer);
    expect(mine).toMatchObject({
      name: `${TAG} Kafue Foods`,
      slug: customer.slug,
      plan: "GROWTH",
      status: "TRIALING",
      access: "FULL",
      activeMembers: 2,
    });
    expect(mine.trialEndsAt).toEqual(org.trialEndsAt);
    expect(mine.createdAt).toEqual(org.createdAt);
    expect(mine.actions).toEqual(["suspend", "activate", "extendTrial", "endTrial", "changePlan"]);
  });

  it("counts only members who can sign in", async () => {
    await db.membership.update({
      where: { userId_organisationId: { userId: customerRep.id, organisationId: customer.id } },
      data: { active: false },
    });
    try {
      expect((await row(customer)).activeMembers).toBe(1);
    } finally {
      await db.membership.update({
        where: { userId_organisationId: { userId: customerRep.id, organisationId: customer.id } },
        data: { active: true },
      });
    }
  });

  it("carries nothing from inside an organisation", async () => {
    expect(Object.keys(await row(customer)).sort()).toEqual([
      "access",
      "actions",
      "activeMembers",
      "createdAt",
      "id",
      "name",
      // E12-10: the end of the paid month, a field of the organisation's own row.
      "paidUntil",
      "plan",
      "slug",
      "status",
      "trialEndsAt",
    ]);
  });
});

describe("commands", () => {
  it("suspends and reactivates, giving back the status it had", async () => {
    const out = await runConsoleCommand(staff, customer.id, { action: "suspend" });
    expect(out.status).toBe("SUSPENDED");
    expect(await saved(customer)).toMatchObject({ status: "SUSPENDED", suspendedFrom: "TRIALING" });
    expect((await row(customer)).actions).toEqual(["reactivate", "changePlan"]);

    await runConsoleCommand(staff, customer.id, { action: "reactivate" });
    expect(await saved(customer)).toMatchObject({ status: "TRIALING", suspendedFrom: null });
  });

  it("changes the plan", async () => {
    await runConsoleCommand(staff, customer.id, { action: "changePlan", plan: "STARTER" });
    expect((await saved(customer)).plan).toBe("STARTER");
    // API access is from Growth up: the organisation's key stops with the move down.
    expect(await userFromApiKey(apiKey)).toBeNull();
    await runConsoleCommand(staff, customer.id, { action: "changePlan", plan: "GROWTH" });
    expect(await userFromApiKey(apiKey)).not.toBeNull();
  });

  it("ends a trial, which makes the organisation read-only, then extends it", async () => {
    const now = new Date();
    await runConsoleCommand(staff, customer.id, { action: "endTrial" }, now);
    expect((await saved(customer)).trialEndsAt).toEqual(now);
    expect(await organisationAccessFor(customer.id)).toBe("READ_ONLY");
    expect((await caught(createLead(customerRep, leadInput("ended")))).code).toBe("FORBIDDEN");

    await runConsoleCommand(staff, customer.id, { action: "extendTrial", days: 7 }, now);
    expect((await saved(customer)).trialEndsAt).toEqual(new Date(now.getTime() + 7 * DAY_MS));
    expect(await organisationAccessFor(customer.id)).toBe("FULL");
    expect((await createLead(customerRep, leadInput("extended"))).id).toBeTruthy();
  });

  it("sets a read-only organisation active, which restores full use at once", async () => {
    await runConsoleCommand(staff, customer.id, { action: "endTrial" });
    expect(await organisationAccessFor(customer.id)).toBe("READ_ONLY");
    await runConsoleCommand(staff, customer.id, { action: "activate" });
    expect((await saved(customer)).status).toBe("ACTIVE");
    expect(await organisationAccessFor(customer.id)).toBe("FULL");
    expect((await createLead(customerRep, leadInput("active"))).id).toBeTruthy();
  });

  it("refuses a command that does not apply, with CONFLICT, and changes nothing", async () => {
    const before = await saved(customer);
    expect(
      (await caught(runConsoleCommand(staff, customer.id, { action: "reactivate" }))).code,
    ).toBe("CONFLICT");
    const same = runConsoleCommand(staff, customer.id, { action: "changePlan", plan: "GROWTH" });
    expect((await caught(same)).message).toMatch(/already on that plan/);
    expect(await saved(customer)).toEqual(before);
    expect(await audit(customer)).toHaveLength(0);
  });

  it("refuses bad input and an organisation that does not exist", async () => {
    const bad = runConsoleCommand(staff, customer.id, { action: "extendTrial", days: 500 });
    expect((await caught(bad)).code).toBe("VALIDATION");
    expect((await caught(runConsoleCommand(staff, customer.id, { action: "delete" }))).code).toBe(
      "VALIDATION",
    );
    const missing = runConsoleCommand(staff, `${TAG}-nobody`, { action: "suspend" });
    expect((await caught(missing)).code).toBe("NOT_FOUND");
  });

  it("will not suspend BalloCRM's own organisation", async () => {
    const previous = process.env.PLATFORM_ORG_SLUG;
    process.env.PLATFORM_ORG_SLUG = home.slug;
    try {
      const err = await caught(runConsoleCommand(staff, home.id, { action: "suspend" }));
      expect(err.code).toBe("CONFLICT");
      expect((await saved(home)).status).toBe("ACTIVE");
    } finally {
      if (previous === undefined) delete process.env.PLATFORM_ORG_SLUG;
      else process.env.PLATFORM_ORG_SLUG = previous;
    }
  });
});

describe("the audit trail", () => {
  it("records every command in the affected organisation, with the platform admin as actor", async () => {
    await runConsoleCommand(staff, customer.id, { action: "changePlan", plan: "ENTERPRISE" });
    await runConsoleCommand(staff, customer.id, { action: "extendTrial", days: 14 });
    await runConsoleCommand(staff, customer.id, { action: "endTrial" });
    await runConsoleCommand(staff, customer.id, { action: "activate" });
    await runConsoleCommand(staff, customer.id, { action: "suspend" });
    await runConsoleCommand(staff, customer.id, { action: "reactivate" });

    const rows = await audit(customer);
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r).toMatchObject({
        actorId: staff.id,
        organisationId: customer.id,
        entity: "Organisation",
        entityId: customer.id,
        action: "UPDATE",
      });
    }
    expect(rows[0]).toMatchObject({ before: { plan: "GROWTH" }, after: { plan: "ENTERPRISE" } });
    expect(rows[3]).toMatchObject({ before: { status: "TRIALING" }, after: { status: "ACTIVE" } });
    expect(rows[4]).toMatchObject({
      before: { status: "ACTIVE", suspendedFrom: null },
      after: { status: "SUSPENDED", suspendedFrom: "ACTIVE" },
    });
    expect(rows[5]).toMatchObject({
      before: { status: "SUSPENDED" },
      after: { status: "ACTIVE" },
    });
    // Nothing is written to the platform admin's own organisation.
    expect(await home.db.auditLog.count({ where: { entity: "Organisation" } })).toBe(0);
    // The organisation's own admin sees it in their audit log.
    const seen = await listAudit(customerAdmin, parseAuditParams({ entity: "Organisation" }));
    expect(seen.total).toBe(6);
    expect(seen.rows[0]?.actor).toBe(staff.name);
  });

  it("is written even while the organisation is suspended or read-only", async () => {
    await runConsoleCommand(staff, customer.id, { action: "suspend" });
    await runConsoleCommand(staff, customer.id, { action: "changePlan", plan: "STARTER" });
    expect(await audit(customer)).toHaveLength(2);
  });
});

describe("a suspended organisation", () => {
  const delivery = { event: "sms.status", id: MESSAGE_ID, status: "SENT" };
  const balloAds = (body: unknown) => {
    const rawBody = JSON.stringify(body);
    return handleBalloAdsWebhook(
      { rawBody, signature: `sha256=${signWebhookBody(rawBody, SECRET)}` },
      {
        secret: SECRET,
        store: prismaWebhookStore(customer.id),
        log: prismaLogWriter(customer.id),
      },
    );
  };
  const counts = async () => ({
    leads: await customer.db.lead.count(),
    events: await customer.db.engagementEvent.count(),
    logs: await customer.db.integrationLog.count(),
  });

  beforeEach(async () => {
    await runConsoleCommand(staff, customer.id, { action: "suspend" });
  });

  it("cannot be opened by a session: no sign-in, no switching, and a live session is closed", async () => {
    // What sign-in and the switcher offer (src/auth.ts reads the same status).
    expect((await listMyOrganisations(customerAdmin)).map((o) => o.id)).not.toContain(customer.id);
    // What `getSessionUser` asks on every request, so a session from before stops working.
    expect(await organisationAccessFor(customer.id)).toBe("SUSPENDED");
    // And whatever a caller still holds, nothing can be written.
    expect((await caught(createLead(customerRep, leadInput("suspended")))).code).toBe("FORBIDDEN");
  });

  it("cannot be opened by API key", async () => {
    expect(await userFromApiKey(apiKey)).toBeNull();
  });

  it("is answered like a bad signature by the email webhook, by its slug", async () => {
    const before = await counts();
    expect(await organisationIdForSlug(customer.slug)).toBeNull();
    const rawBody = JSON.stringify({ from: CONTACT_EMAIL, subject: "Quote", text: "Hi" });
    const signature = signPayload(SECRET, rawBody);
    const bySlug = await handleInboundEmail({
      organisationId: await organisationIdForSlug(customer.slug),
      rawBody,
      signature,
      secret: SECRET,
    });
    expect(bySlug.status).toBe(401);
    // Even handed the id directly, the handler refuses the same way.
    const byId = await handleInboundEmail({
      organisationId: customer.id,
      rawBody,
      signature,
      secret: SECRET,
    });
    expect(byId.status).toBe(401);
    expect(byId.body).toEqual(bySlug.body);
    expect(await counts()).toEqual(before);
  });

  it("is answered like a bad signature by the BalloAds webhook, also for a receipt with no slug", async () => {
    const before = await counts();
    // A delivery receipt without ?org= finds its organisation by the message it is about.
    expect(await organisationIdForMessage(MESSAGE_ID)).toBe(customer.id);
    const receipt = await balloAds(delivery);
    expect(receipt.status).toBe(401);
    expect(receipt.body).toEqual({
      error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." },
    });
    const reply = await balloAds({ event: "sms.reply", from: "+260971234567", message: "Hi" });
    expect(reply.status).toBe(401);
    expect(await counts()).toEqual(before);
    const event = await customer.db.engagementEvent.findFirstOrThrow({ where: { type: "SMS" } });
    expect(event.meta).toEqual({ messageId: MESSAGE_ID, status: "QUEUED" });
  });

  it("has no enquiry form", async () => {
    const before = await counts();
    const res = await submitWebsiteEnquiry(
      {
        company: `${TAG} Mwanza Hardware`,
        contactName: "Grace Mwanza",
        email: `grace@${TAG}-hardware.zm`,
        phone: "",
        message: "Need internet",
        website: "",
      },
      { clientKey: `${TAG}-ip`, organisationSlug: customer.slug },
    );
    expect(res).toEqual({ ok: false, code: "NOT_FOUND", message: "This form is not available." });
    expect(await counts()).toEqual(before);
  });

  it("comes back whole when reactivated", async () => {
    await runConsoleCommand(staff, customer.id, { action: "reactivate" });
    expect(await userFromApiKey(apiKey)).toMatchObject({ organisationId: customer.id });
    expect(await organisationIdForSlug(customer.slug)).toBe(customer.id);
    expect((await balloAds(delivery)).status).toBe(200);
    const leads = await listLeads(customerRep, parseLeadListParams({ q: TAG }));
    expect(leads.total).toBeGreaterThan(0);
  });
});
