import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { withAudit } from "@/lib/audit";
import { userFromApiKey } from "@/lib/api-auth";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import {
  assertOrganisationWritable,
  organisationAccessFor,
  organisationIdForSlug,
  writableOrganisationIds,
} from "@/lib/organisation";
import {
  ALWAYS_WRITABLE_MODELS,
  FORM_CLOSED_MESSAGE,
  READ_ONLY_MESSAGE,
  SUSPENDED_MESSAGE,
} from "@/lib/organisation-access";
import { TRIAL_DAYS } from "@/lib/plans";
import { tenantDb } from "@/lib/tenant-db";
import {
  changeUser,
  createApiKey,
  createProduct,
  createUser,
  exportAccount,
} from "@/modules/cims/mutations";
import { listAudit } from "@/modules/cims/queries";
import { parseAuditParams } from "@/modules/cims/service";
import { handleInboundEmail } from "@/modules/integrations/email-inbound/handler";
import { signPayload } from "@/modules/integrations/email-inbound/service";
import { prismaLogWriter } from "@/modules/integrations/log";
import { signWebhookBody } from "@/modules/integrations/service";
import { handleBalloAdsWebhook } from "@/modules/integrations/webhook";
import { prismaWebhookStore } from "@/modules/integrations/webhook-store";
import { listInsights } from "@/modules/intelligence/queries";
import { runNightlyJob } from "@/modules/intelligence/mutations";
import { schedulerTick } from "@/modules/intelligence/scheduler";
import { skipOnboarding } from "@/modules/onboarding/mutations";
import { getCurrentOrganisation } from "@/modules/organisations/queries";
import { createLeadFromApi, submitWebsiteEnquiry } from "@/modules/pipeline/intake/handler";
import { createLead } from "@/modules/pipeline/mutations";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

// E12-11 against a real database: a TRIALING organisation whose trial has ended is read-only.
// Members read and export; nothing is created, changed or deleted, by session, API key, webhook,
// public form or job. Making it ACTIVE restores everything at once. ACTIVE and ENTERPRISE
// organisations are never affected. The same gate closes a suspended organisation (E12-14).

const TAG = `ro${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY_MS = 86_400_000;
const SECRET = `${TAG}-secret`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let expired: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let accountId: string;
let apiKey: string;
const CONTACT_EMAIL = `${TAG}.ruth@kafue.example`;
const MESSAGE_ID = `sms_${TAG}`;

type State = "expired" | "trialing" | "active" | "enterprise" | "suspended";

/** Puts the organisation in one of the states the rule tells apart. */
async function set(org: TestOrg, state: State, now = new Date()) {
  const past = new Date(now.getTime() - 1000);
  const future = new Date(now.getTime() + 3 * DAY_MS);
  const data = {
    expired: { status: "TRIALING", plan: "GROWTH", trialEndsAt: past },
    trialing: { status: "TRIALING", plan: "GROWTH", trialEndsAt: future },
    active: { status: "ACTIVE", plan: "GROWTH", trialEndsAt: past },
    enterprise: { status: "TRIALING", plan: "ENTERPRISE", trialEndsAt: past },
    suspended: { status: "SUSPENDED", plan: "GROWTH", trialEndsAt: future },
  } as const;
  await db.organisation.update({ where: { id: org.id }, data: data[state] });
}

const leadInput = (n: string) => ({
  company: `${TAG} Kafue Valley Foods ${n}`,
  contactName: "Ruth Phiri",
  email: `${n}@${TAG}.example`,
  phone: "",
  sector: "RETAIL",
  source: "Website",
  status: "NEW",
  notes: "",
});

const enquiry = (n: string) => ({
  company: `${TAG} Mwanza Hardware ${n}`,
  contactName: "Grace Mwanza",
  email: `${n}@${TAG}-hardware.zm`,
  phone: "0977 555 123",
  message: "Need internet for 4 shops",
  website: "",
});

function inboundEmail(org: TestOrg, messageId: string, signed = true) {
  const rawBody = JSON.stringify({ from: CONTACT_EMAIL, subject: "Quote", text: "Hi", messageId });
  return handleInboundEmail({
    organisationId: org.id,
    rawBody,
    signature: signed ? signPayload(SECRET, rawBody) : "sha256=bad",
    secret: SECRET,
  });
}

function balloAds(org: TestOrg, body: unknown, signed = true) {
  const rawBody = JSON.stringify(body);
  return handleBalloAdsWebhook(
    { rawBody, signature: signed ? `sha256=${signWebhookBody(rawBody, SECRET)}` : "sha256=bad" },
    { secret: SECRET, store: prismaWebhookStore(org.id), log: prismaLogWriter(org.id) },
  );
}
const delivery = { event: "sms.status", id: MESSAGE_ID, status: "SENT" };

/** Row counts of everything a refused write could have touched. */
async function snapshot(org: TestOrg) {
  return {
    leads: await org.db.lead.count(),
    events: await org.db.engagementEvent.count(),
    products: await org.db.product.count(),
    members: await db.membership.count({ where: { organisationId: org.id } }),
    audit: await org.db.auditLog.count(),
    logs: await org.db.integrationLog.count(),
    notifications: await org.db.notification.count(),
  };
}

beforeAll(async () => {
  expired = await createTestOrg(TAG);
  admin = await expired.user("admin", "ADMIN");
  rep = await expired.user("rep", "REP");
  accountId = (
    await expired.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  await expired.db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: "Phiri", email: CONTACT_EMAIL },
  });
  await expired.db.engagementEvent.create({
    data: {
      accountId,
      type: "SMS",
      title: "Sent",
      occurredAt: new Date(),
      meta: { messageId: MESSAGE_ID },
    },
  });
  await db.organisation.update({ where: { id: expired.id }, data: { plan: "GROWTH" } });
  apiKey = (await createApiKey(admin, { name: "ERP sync" })).key;
  await createLead(rep, leadInput("before"));
  await set(expired, "expired");
}, 120_000);

afterAll(async () => {
  await expired?.remove();
  await db.$disconnect();
});

describe("the rule, read from the database", () => {
  it("is read-only once the trial end has passed, full one second before", async () => {
    const org = await db.organisation.findUniqueOrThrow({ where: { id: expired.id } });
    const ends = org.trialEndsAt!;
    expect(await organisationAccessFor(expired.id, new Date(ends.getTime() - 1000))).toBe("FULL");
    expect(await organisationAccessFor(expired.id, ends)).toBe("READ_ONLY");
    expect(await organisationAccessFor(expired.id)).toBe("READ_ONLY");
  });

  it("counts a trial from sign-up as 14 full days", async () => {
    const start = new Date("2026-11-01T08:00:00.000Z");
    const ends = new Date(start.getTime() + TRIAL_DAYS * DAY_MS);
    await db.organisation.update({ where: { id: expired.id }, data: { trialEndsAt: ends } });
    try {
      // The last second of day 14, then the first of day 15.
      expect(await organisationAccessFor(expired.id, new Date(ends.getTime() - 1000))).toBe("FULL");
      expect(await organisationAccessFor(expired.id, ends)).toBe("READ_ONLY");
    } finally {
      await set(expired, "expired");
    }
  });

  it("treats an organisation that does not exist as closed", async () => {
    expect(await organisationAccessFor(`${TAG}-nobody`)).toBe("SUSPENDED");
    expect((await caught(assertOrganisationWritable(`${TAG}-nobody`))).code).toBe("FORBIDDEN");
  });
});

describe("the tenant client of a read-only organisation", () => {
  const delegate = (model: string) => model.charAt(0).toLowerCase() + model.slice(1);
  const tenantModels = Prisma.dmmf.datamodel.models
    .filter((m) => m.fields.some((f) => f.name === "organisationId"))
    .map((m) => m.name);
  type Deleter = { deleteMany(args: { where: { id: string } }): Promise<{ count: number }> };

  it("covers every business table", () => {
    expect(tenantModels.length).toBeGreaterThan(20);
  });

  it.each(tenantModels)(
    "refuses a write to %s unless it is the platform's own log",
    async (model) => {
      const client = tenantDb(expired.id) as unknown as Record<string, Deleter>;
      // A delete that matches no row: harmless where it is allowed, refused where it is gated.
      const result = await client[delegate(model)]!.deleteMany({
        where: { id: `${TAG}-none` },
      }).catch((e: unknown) => e as AppError);
      if (ALWAYS_WRITABLE_MODELS.has(model)) {
        expect(result).toEqual({ count: 0 });
      } else {
        expect(result).toMatchObject({ code: "FORBIDDEN", message: READ_ONLY_MESSAGE });
      }
    },
  );

  it("refuses every kind of write, and a write inside a transaction", async () => {
    const client = tenantDb(expired.id);
    const product = { code: `${TAG}-P`, name: "Fibre", category: "Connectivity", listPrice: 100 };
    const attempts = [
      client.product.create({ data: product }),
      client.product.createMany({ data: [product] }),
      client.product.update({ where: { id: "none" }, data: { name: "x" } }),
      client.product.updateMany({ where: { id: "none" }, data: { name: "x" } }),
      client.product.upsert({ where: { id: "none" }, create: product, update: {} }),
      client.product.delete({ where: { id: "none" } }),
      client.product.deleteMany({ where: { id: "none" } }),
      client.$transaction(async (tx) => tx.product.create({ data: product })),
    ];
    for (const attempt of attempts) {
      expect((await caught(attempt)).message).toBe(READ_ONLY_MESSAGE);
    }
    expect(await client.product.count()).toBe(0);
  });

  it("still reads", async () => {
    const client = tenantDb(expired.id);
    expect(await client.account.count()).toBe(1);
    expect(await client.lead.findMany({ select: { id: true } })).toHaveLength(1);
  });
});

describe("a read-only organisation, by every way in", () => {
  it("refuses a signed-in member's action with FORBIDDEN and the way to continue", async () => {
    const before = await snapshot(expired);
    const err = await caught(createLead(rep, leadInput("session")));
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toMatch(/trial has ended/);
    // E12-10: the way to continue is to pay, in Settings, Billing.
    expect(err.message).toMatch(/\/settings\?tab=billing/);
    expect(await snapshot(expired)).toEqual(before);
  });

  it("refuses an audited action before it starts, so nothing is half done", async () => {
    let ran = false;
    const err = await caught(
      withAudit({ actor: admin, entity: "Probe", entityId: "1", action: "UPDATE" }, async () => {
        ran = true;
      }),
    );
    expect(err.message).toBe(READ_ONLY_MESSAGE);
    expect(ran).toBe(false);
  });

  it("refuses an action with no signed-in user (a webhook, a job) the same way", async () => {
    let ran = false;
    const entry = {
      actor: null,
      organisationId: expired.id,
      entity: "Probe",
      entityId: "1",
      action: "CREATE",
    } as const;
    const err = await caught(
      withAudit(entry, async () => {
        ran = true;
      }),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(ran).toBe(false);
  });

  it("refuses the writes that go to the platform's own tables: members and settings", async () => {
    const before = await snapshot(expired);
    const add = createUser(admin, {
      name: "Lombe Tembo",
      email: `${TAG}-lombe@test.local`,
      role: "REP",
      password: "long-enough-1",
    });
    expect((await caught(add)).message).toBe(READ_ONLY_MESSAGE);
    expect((await caught(changeUser(admin, rep.id, { role: "MANAGER" }))).message).toBe(
      READ_ONLY_MESSAGE,
    );
    // Not yet set up, so skipping onboarding would be a real change to the organisation.
    await db.organisation.update({ where: { id: expired.id }, data: { onboardedAt: null } });
    try {
      expect((await caught(skipOnboarding(admin, new Date("2030-01-01")))).message).toBe(
        READ_ONLY_MESSAGE,
      );
      const after = await db.organisation.findUniqueOrThrow({ where: { id: expired.id } });
      expect(after.onboardedAt).toBeNull();
    } finally {
      await db.organisation.update({
        where: { id: expired.id },
        data: { onboardedAt: new Date() },
      });
    }
    expect(await db.user.count({ where: { email: `${TAG}-lombe@test.local` } })).toBe(0);
    expect(await snapshot(expired)).toEqual(before);
  });

  it("refuses settings changes and new API keys", async () => {
    const product = { code: `${TAG}V`, name: "Fibre", category: "Connectivity", listPrice: "1" };
    expect((await caught(createProduct(admin, product))).code).toBe("FORBIDDEN");
    expect((await caught(createApiKey(admin, { name: "Another" }))).message).toBe(
      READ_ONLY_MESSAGE,
    );
  });

  it("lets an API key read, and refuses its writes", async () => {
    const before = await snapshot(expired);
    const user = await userFromApiKey(apiKey);
    expect(user).toMatchObject({ organisationId: expired.id, id: admin.id });
    const read = await listLeads(user!, parseLeadListParams({ q: TAG }));
    expect(read.total).toBe(1);

    expect((await caught(createLead(user!, leadInput("api")))).message).toBe(READ_ONLY_MESSAGE);
    const intake = createLeadFromApi(user!, { company: `${TAG} Api Co`, email: `api@${TAG}.zm` });
    expect((await caught(intake)).message).toBe(READ_ONLY_MESSAGE);
    expect(await snapshot(expired)).toEqual(before);
  });

  it("answers a signed email webhook 403 and stores nothing", async () => {
    const before = await snapshot(expired);
    const res = await inboundEmail(expired, `${TAG}-m1`);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: { code: "FORBIDDEN", message: READ_ONLY_MESSAGE } });
    expect(await snapshot(expired)).toEqual(before);
  });

  it("still answers a badly signed email webhook 401, before saying anything else", async () => {
    expect((await inboundEmail(expired, `${TAG}-m2`, false)).status).toBe(401);
  });

  it("answers a signed BalloAds webhook 403 and stores nothing", async () => {
    const before = await snapshot(expired);
    const receipt = await balloAds(expired, delivery);
    expect(receipt.status).toBe(403);
    expect(receipt.body).toEqual({ error: { code: "FORBIDDEN", message: READ_ONLY_MESSAGE } });
    const reply = await balloAds(expired, {
      event: "sms.reply",
      from: "+260971234567",
      message: `${TAG} call me`,
    });
    expect(reply.status).toBe(403);
    expect((await balloAds(expired, delivery, false)).status).toBe(401);
    expect(await snapshot(expired)).toEqual(before);
    const event = await expired.db.engagementEvent.findFirstOrThrow({ where: { type: "SMS" } });
    expect(event.meta).toEqual({ messageId: MESSAGE_ID });
  });

  it("closes the public enquiry form: the visitor is told, nothing is stored", async () => {
    const before = await snapshot(expired);
    const res = await submitWebsiteEnquiry(enquiry("form"), {
      clientKey: `${TAG}-ip1`,
      organisationSlug: expired.slug,
    });
    expect(res).toEqual({ ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE });
    expect(await snapshot(expired)).toEqual(before);
  });

  it("is skipped by the nightly job, and refuses a run asked for by hand", async () => {
    expect(await writableOrganisationIds()).not.toContain(expired.id);
    const before = await snapshot(expired);
    await schedulerTick();
    expect(await snapshot(expired)).toEqual(before);
    expect((await caught(runNightlyJob({ actor: admin }))).message).toBe(READ_ONLY_MESSAGE);
  });
});

describe("what a read-only organisation keeps", () => {
  it("reads its records", async () => {
    const leads = await listLeads(rep, parseLeadListParams({ q: TAG }));
    expect(leads.rows.map((l) => l.company)).toEqual([`${TAG} Kafue Valley Foods before`]);
    const audit = await listAudit(admin, parseAuditParams({}));
    expect(audit.total).toBeGreaterThan(0);
  });

  it("reads the insights feed without building it", async () => {
    const feed = await listInsights(admin);
    expect(feed.items).toEqual([]);
    expect(await expired.db.insight.count()).toBe(0);
  });

  it("exports, and the export is audited", async () => {
    const before = await expired.db.auditLog.count({ where: { action: "EXPORT" } });
    const out = await exportAccount(admin, accountId);
    expect(out.account.id).toBe(accountId);
    expect(out.contacts).toHaveLength(1);
    expect(await expired.db.auditLog.count({ where: { action: "EXPORT" } })).toBe(before + 1);
  });

  it("can be found by its slug and opened by its members", async () => {
    expect(await organisationIdForSlug(expired.slug)).toBe(expired.id);
    const current = await getCurrentOrganisation(admin);
    expect(current).toMatchObject({ access: "READ_ONLY", status: "TRIALING", trialDaysLeft: 0 });
    expect(current?.trialEndsAt).toBeInstanceOf(Date);
  });
});

describe("leaving read-only", () => {
  it("writes again at once when the organisation is made ACTIVE", async () => {
    await set(expired, "active");
    try {
      expect(await organisationAccessFor(expired.id)).toBe("FULL");
      const lead = await createLead(rep, leadInput("active"));
      expect(lead.id).toBeTruthy();
      expect((await inboundEmail(expired, `${TAG}-m3`)).status).toBe(201);
      expect((await balloAds(expired, delivery)).status).toBe(200);
      const form = await submitWebsiteEnquiry(enquiry("active"), {
        clientKey: `${TAG}-ip2`,
        organisationSlug: expired.slug,
      });
      expect(form).toMatchObject({ ok: true, receipt: { path: "email" } });
      expect(await writableOrganisationIds()).toContain(expired.id);
      expect((await getCurrentOrganisation(admin))?.access).toBe("FULL");
    } finally {
      await set(expired, "expired");
    }
    expect((await caught(createLead(rep, leadInput("again")))).code).toBe("FORBIDDEN");
  });

  it("never applies to an ENTERPRISE organisation, whatever its trial date", async () => {
    await set(expired, "enterprise");
    try {
      expect((await createLead(rep, leadInput("enterprise"))).id).toBeTruthy();
    } finally {
      await set(expired, "expired");
    }
  });

  it("does not apply while the trial is running", async () => {
    await set(expired, "trialing");
    try {
      expect((await createLead(rep, leadInput("trialing"))).id).toBeTruthy();
      expect((await getCurrentOrganisation(admin))?.access).toBe("FULL");
    } finally {
      await set(expired, "expired");
    }
  });
});

describe("a suspended organisation", () => {
  it("is refused every write by the same gate", async () => {
    await set(expired, "suspended");
    try {
      const before = await snapshot(expired);
      expect((await caught(createLead(rep, leadInput("suspended")))).message).toBe(
        SUSPENDED_MESSAGE,
      );
      const direct = tenantDb(expired.id).lead.deleteMany({ where: { id: "none" } });
      expect((await caught(direct)).message).toBe(SUSPENDED_MESSAGE);
      expect(await snapshot(expired)).toEqual(before);
    } finally {
      await set(expired, "expired");
    }
  });
});
