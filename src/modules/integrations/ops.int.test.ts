import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { changeOpportunityStage } from "@/modules/pipeline/mutations";

import { callContact, pushWonOrder, smsContact, syncAccountToEspf, testAdapter } from "./mutations";
import { listIntegrationLog } from "./queries";
import type { RegistryConfig } from "./registry";
import { signWebhookBody } from "./service";
import type { HttpClient, HttpRequest } from "./types";
import { handleBalloAdsWebhook } from "./webhook";
import { prismaWebhookStore } from "./webhook-store";

// E9-04 to E9-07 against a real database. The HTTP side of the adapters is faked (no service
// needed); the IntegrationLog writer, audit and engagement events are real.
const TAG = `io${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const userIds: string[] = [];
const logIds: string[] = [];
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let readonly: SessionUser;
let accountId: string;
let contactId: string;
let noPhoneId: string;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};

/** A fake mock-integrations service that records what it was sent. */
function fakeService(opts: { fail?: boolean } = {}) {
  const calls: HttpRequest[] = [];
  let n = 0;
  const http: HttpClient = async (req) => {
    calls.push(req);
    n += 1;
    if (opts.fail) return { status: 503, body: { detail: "ERP is down." } };
    const path = new URL(req.url).pathname;
    if (path === "/erp/orders") return { status: 201, body: { erpOrderId: `ERP-${TAG}-${n}` } };
    if (path === "/espf/accounts") {
      return { status: 201, body: { espfId: `ESPF-${TAG}`, status: "ACTIVE" } };
    }
    if (path === "/telephony/call") {
      return { status: 200, body: { callId: `CALL-${TAG}-${n}`, durationSeconds: 252 } };
    }
    if (path === "/sms") return { status: 200, body: { id: `SMS-${TAG}-${n}`, status: "QUEUED" } };
    if (path === "/email/send") return { status: 200, body: { messageId: `EM-${TAG}-${n}` } };
    return { status: 404, body: { detail: "Not found" } };
  };
  return { http, calls };
}

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

async function newDeal(name: string) {
  const o = await db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} ${name}`,
      productCodes: [],
      amount: 1_000_000,
      stage: "NEGOTIATE",
      closeDate: new Date("2027-03-31"),
      ownerId: rep.id,
    },
  });
  return o.id;
}

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"]) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${s}@test.local`, name: `User ${s}`, password: "x", role },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  admin = await mk("admin", "ADMIN");
  manager = await mk("mgr", "MANAGER");
  rep = await mk("rep", "REP");
  readonly = await mk("ro", "READONLY");
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  contactId = (
    await db.contact.create({
      data: { accountId, firstName: "Mutale", lastName: "Phiri", phone: "+260971234567" },
    })
  ).id;
  noPhoneId = (await db.contact.create({ data: { accountId, firstName: "No", lastName: "Phone" } }))
    .id;
});

afterAll(async () => {
  await db.integrationLog.deleteMany({
    where: { OR: [{ id: { in: logIds } }, { payload: { string_contains: TAG } }] },
  });
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.engagementEvent.deleteMany({ where: { accountId } });
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.product.deleteMany({ where: { code: `${TAG}-P` } });
});

describe("E9-04 Integrations tab", () => {
  it("each test button adds a row that the tab lists first", async () => {
    const { http } = fakeService();
    for (const adapter of ["sms", "telephony", "erp", "espf", "email"]) {
      const r = await testAdapter(admin, { adapter }, { config, http });
      expect(r.ok).toBe(true);
      logIds.push(r.logId as string);
      const rows = await listIntegrationLog(admin);
      expect(rows[0]?.id).toBe(r.logId);
    }
  });

  it("a failed test is listed as failed", async () => {
    const { http } = fakeService({ fail: true });
    const r = await testAdapter(admin, { adapter: "erp" }, { config, http });
    expect(r).toMatchObject({ ok: false, error: "ERP is down." });
    logIds.push(r.logId as string);
    const row = (await listIntegrationLog(admin)).find((x) => x.id === r.logId);
    expect(row).toMatchObject({ failed: true, adapter: "ERP", detail: "ERP is down." });
  });

  it("lists at most 20 rows, and only for admins", async () => {
    expect((await listIntegrationLog(admin)).length).toBeLessThanOrEqual(20);
    expect((await caught(listIntegrationLog(manager))).code).toBe("FORBIDDEN");
    expect((await caught(testAdapter(manager, { adapter: "sms" }))).code).toBe("FORBIDDEN");
    expect((await caught(testAdapter(admin, { adapter: "fax" }))).code).toBe("VALIDATION");
  });
});

describe("E9-05 ERP push on a won deal", () => {
  it("moving a deal to won pushes its order, and the ERP id shows in the log (TC-73)", async () => {
    const { http, calls } = fakeService();
    const id = await newDeal("Won deal");
    const saved = await changeOpportunityStage(
      rep,
      id,
      { stage: "CLOSED_WON" },
      { integrations: { config, http } },
    );
    expect(saved.stage).toBe("CLOSED_WON");
    const erpCalls = calls.filter((c) => c.url.endsWith("/erp/orders"));
    expect(erpCalls).toHaveLength(1);
    expect(erpCalls[0]?.body).toMatchObject({
      externalRef: id,
      accountRef: accountId,
      accountName: `${TAG} Kafue Foods`,
      lineItems: [{ quantity: 1, unitPrice: 1_000_000 }],
    });
    const opp = await db.opportunity.findUniqueOrThrow({ where: { id } });
    expect(opp.erpOrderId).toMatch(/^ERP-/);
    const row = (await listIntegrationLog(admin)).find((r) => r.ref === opp.erpOrderId);
    expect(row).toMatchObject({ adapter: "ERP", failed: false, op: "pushOrder" });
  });

  it("an ERP failure is logged as failed and the deal is still won", async () => {
    const { http } = fakeService({ fail: true });
    const id = await newDeal("ERP down");
    const saved = await changeOpportunityStage(
      rep,
      id,
      { stage: "CLOSED_WON" },
      { integrations: { config, http } },
    );
    expect(saved.stage).toBe("CLOSED_WON");
    const opp = await db.opportunity.findUniqueOrThrow({ where: { id } });
    expect(opp).toMatchObject({ stage: "CLOSED_WON", erpOrderId: null, erpPushedAt: null });
    const rows = await db.integrationLog.findMany({
      where: {
        adapter: "ERP",
        payload: { path: ["request", "order", "externalRef"], equals: id },
      },
    });
    expect(rows.map((r) => r.status)).toEqual(["FAILED"]);
  });

  it("the same deal is never pushed twice", async () => {
    const { http, calls } = fakeService();
    const id = await newDeal("Twice");
    const deps = { integrations: { config, http } };
    await changeOpportunityStage(rep, id, { stage: "CLOSED_WON" }, deps);
    // Reopened and won again, plus two pushes at once.
    await changeOpportunityStage(rep, id, { stage: "NEGOTIATE" }, deps);
    await changeOpportunityStage(rep, id, { stage: "CLOSED_WON" }, deps);
    const again = await Promise.all([
      pushWonOrder(id, { config, http }),
      pushWonOrder(id, { config, http }),
    ]);
    expect(again.every((r) => !r.pushed)).toBe(true);
    expect(calls.filter((c) => c.url.endsWith("/erp/orders"))).toHaveLength(1);
  });

  it("a deal that is not won is not pushed", async () => {
    const { http, calls } = fakeService();
    const id = await newDeal("Open");
    expect(await pushWonOrder(id, { config, http })).toMatchObject({
      pushed: false,
      reason: "NOT_WON",
    });
    expect(calls).toHaveLength(0);
  });
});

describe("E9-06 call and SMS from a contact", () => {
  it("a call creates a CALL event with its duration on the account, logged", async () => {
    const { http } = fakeService();
    const r = await callContact(rep, contactId, { config, http });
    expect(r).toMatchObject({ durationSeconds: 252, duration: "4m 12s" });
    const ev = await db.engagementEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    expect(ev).toMatchObject({ accountId, contactId, type: "CALL", body: "Duration 4m 12s" });
    expect(ev.meta).toMatchObject({ durationSeconds: 252, integrationLogId: r.logId });
    const log = await db.integrationLog.findUniqueOrThrow({ where: { id: r.logId as string } });
    expect(log).toMatchObject({ adapter: "TELEPHONY", status: "OK" });
  });

  it("an SMS creates a QUEUED SMS event that the delivery receipt moves to SENT", async () => {
    const { http } = fakeService();
    const r = await smsContact(
      rep,
      contactId,
      { message: "See you at the DC tour" },
      { config, http },
    );
    expect(r.status).toBe("QUEUED");
    const ev = await db.engagementEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    expect(ev).toMatchObject({ type: "SMS", body: "See you at the DC tour" });
    expect(ev.meta).toMatchObject({ status: "QUEUED" });
    const messageId = (ev.meta as { messageId: string }).messageId;
    const log = await db.integrationLog.findUniqueOrThrow({ where: { id: r.logId as string } });
    expect(log).toMatchObject({ adapter: "SMS", status: "OK" });

    const secret = "test-secret";
    const rawBody = JSON.stringify({ event: "sms.status", id: messageId, status: "SENT" });
    const res = await handleBalloAdsWebhook(
      { rawBody, signature: `sha256=${signWebhookBody(rawBody, secret)}` },
      { secret, store: prismaWebhookStore },
    );
    expect(res.status).toBe(200);
    const after = await db.engagementEvent.findUniqueOrThrow({ where: { id: r.eventId } });
    expect(after.meta).toMatchObject({ status: "SENT" });
  });

  it("is refused without a phone, for roles that cannot log engagement, and on bad input", async () => {
    const { http } = fakeService();
    expect((await caught(callContact(rep, noPhoneId, { config, http }))).code).toBe("VALIDATION");
    expect((await caught(callContact(readonly, contactId, { config, http }))).code).toBe(
      "FORBIDDEN",
    );
    expect(
      (await caught(smsContact(rep, contactId, { message: "  " }, { config, http }))).code,
    ).toBe("VALIDATION");
  });

  it("a failed call is logged as failed and creates no event", async () => {
    const { http } = fakeService({ fail: true });
    const before = await db.engagementEvent.count({ where: { accountId, type: "CALL" } });
    expect((await caught(callContact(rep, contactId, { config, http }))).code).toBe("INTERNAL");
    expect(await db.engagementEvent.count({ where: { accountId, type: "CALL" } })).toBe(before);
  });
});

describe("E9-07 eSPF sync", () => {
  it("sends {externalRef, name, sector, services[]}; the id and status show in the log", async () => {
    await db.subscription.create({
      data: {
        accountId,
        // its own product: other files create and delete theirs while this one runs
        productCode: (
          await db.product.create({
            data: {
              code: `${TAG}-P`,
              name: `${TAG} Fibre`,
              category: "Connectivity",
              listPrice: 100,
            },
          })
        ).code,
        annualValue: 100,
        startDate: new Date("2026-01-01"),
      },
    });
    const { http, calls } = fakeService();
    const r = await syncAccountToEspf(manager, accountId, { config, http });
    expect(r).toMatchObject({ espfId: `ESPF-${TAG}`, status: "ACTIVE" });
    expect(calls[0]?.body).toEqual({
      externalRef: accountId,
      name: `${TAG} Kafue Foods`,
      sector: "RETAIL",
      services: [expect.any(String)],
    });
    const row = (await listIntegrationLog(admin)).find((x) => x.id === r.logId);
    expect(row).toMatchObject({ adapter: "ESPF", ref: `ESPF-${TAG}`, failed: false });
    expect(row?.detail).toContain("ACTIVE");
  });

  it("is for managers and admins only", async () => {
    const { http } = fakeService();
    expect((await caught(syncAccountToEspf(rep, accountId, { config, http }))).code).toBe(
      "FORBIDDEN",
    );
    await expect(syncAccountToEspf(admin, accountId, { config, http })).resolves.toMatchObject({
      status: "ACTIVE",
    });
  });
});
