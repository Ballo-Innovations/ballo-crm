import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { assertOrganisationWritable, organisationAccessFor } from "@/lib/organisation";
import { PAYMENT_GRACE_DAYS } from "@/lib/organisation-access";
import { signLipilaCallback } from "@/modules/integrations/adapters/lipila/webhook";
import type { MobileMoneyCollection, PaymentProviderState } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  changePlan,
  checkPayment,
  settleByReference,
  startPayment,
  type PaymentsPort,
} from "./mutations";
import { getBilling } from "./queries";
import { ABANDON_AFTER_MS, addMonths } from "./service";
import { handleLipilaCallback } from "./webhook";

// E12-10 against a real database, from the ticket: an ADMIN pays for Starter or Growth for the
// active members; a confirmed payment makes the organisation ACTIVE with a paid-until date; a
// failed or abandoned one changes nothing; invoices are listed; plan changes are audited; the
// provider's callbacks are verified and idempotent. The provider is a fake: no network.

const TAG = `bl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY = 86_400_000;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

/** A provider whose next answers are scripted per reference. */
function fakeProvider() {
  const asked: MobileMoneyCollection[] = [];
  const checks: string[] = [];
  const states = new Map<string, Partial<PaymentProviderState>>();
  let unreachable = false;
  const port: PaymentsPort = {
    provider: "mock",
    async collectMobileMoney(req) {
      asked.push(req);
      if (unreachable) {
        return {
          ok: false,
          error: { code: "NETWORK", message: "connect ECONNREFUSED" },
          logId: null,
        };
      }
      states.set(req.reference, { status: "PENDING" });
      return {
        ok: true,
        data: { reference: req.reference, status: "PENDING", providerRef: "LP-1" },
        logId: null,
      };
    },
    async checkStatus(reference) {
      checks.push(reference);
      const state = states.get(reference) ?? { status: "PENDING" };
      return { ok: true, data: { reference, status: "PENDING", ...state }, logId: null };
    },
  };
  return {
    port,
    asked,
    checks,
    set: (reference: string, state: Partial<PaymentProviderState>) => states.set(reference, state),
    down: (value: boolean) => (unreachable = value),
  };
}

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let provider: ReturnType<typeof fakeProvider>;

const orgRow = () => db.organisation.findUniqueOrThrow({ where: { id: org.id } });
const paymentRow = (id: string) => org.db.payment.findUniqueOrThrow({ where: { id } });
const reset = (data: Parameters<typeof db.organisation.update>[0]["data"]) =>
  db.organisation.update({ where: { id: org.id }, data });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
}, 120_000);

beforeEach(async () => {
  provider = fakeProvider();
  await org.db.payment.deleteMany({});
  await reset({
    status: "TRIALING",
    plan: "STARTER",
    trialEndsAt: new Date(Date.now() + 5 * DAY),
    paidUntil: null,
    nextPlan: null,
  });
});

afterAll(async () => {
  await org?.remove();
  await db.$disconnect();
});

const pay = (plan = "STARTER", phone = "0971234567", now = new Date()) =>
  startPayment(
    admin,
    { plan, phone },
    { payments: provider.port, now, appUrl: "https://crm.test" },
  );

describe("paying for a plan", () => {
  it("asks the provider for seats x pricePerSeat and records the payment as pending", async () => {
    const started = await pay("GROWTH");
    expect(started.status).toBe("PENDING");
    expect(provider.asked).toHaveLength(1);
    expect(provider.asked[0]).toMatchObject({
      amount: 2 * 95_000, // two active members
      currency: "ZMW",
      accountNumber: "260971234567",
      callbackUrl: `https://crm.test/api/v1/webhooks/lipila?org=${org.slug}`,
    });
    const row = await paymentRow(started.id);
    expect(row).toMatchObject({
      status: "PENDING",
      plan: "GROWTH",
      seats: 2,
      amount: 190_000,
      method: "MOBILE_MONEY",
      network: "AIRTEL",
      accountMasked: "*********567",
      providerRef: "LP-1",
    });
    // No card or wallet secret: the full number is not stored.
    expect(JSON.stringify(row)).not.toContain("260971234567");
    expect((await orgRow()).status).toBe("TRIALING");
  });

  it("a confirmed payment makes the organisation ACTIVE on that plan, paid until the month's end", async () => {
    const started = await pay("GROWTH");
    const payment = await paymentRow(started.id);
    provider.set(payment.reference, { status: "SUCCEEDED", amount: 190_000, currency: "ZMW" });

    const checked = await checkPayment(admin, started.id, { payments: provider.port });
    expect(checked.status).toBe("PAID");
    const paid = await paymentRow(started.id);
    expect(paid.invoiceNumber).toMatch(/^INV-\d{4}-0001$/);
    expect(paid.confirmedAt).not.toBeNull();
    const o = await orgRow();
    expect(o).toMatchObject({ status: "ACTIVE", plan: "GROWTH", nextPlan: null });
    expect(o.paidUntil).toEqual(paid.periodEnd);
    // The month starts when the trial ends, so no trial day is lost.
    expect(paid.periodEnd).toEqual(addMonths(paid.periodStart, 1));

    const audit = await org.db.auditLog.findMany({
      where: { entityId: { in: [org.id, started.id] } },
    });
    expect(audit.map((a) => `${a.entity} ${a.action}`).sort()).toEqual([
      "Organisation UPDATE",
      "Payment CREATE",
      "Payment UPDATE",
    ]);
  });

  it("confirms once, however many status checks and callbacks arrive", async () => {
    const started = await pay();
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });

    const results = await Promise.all([
      checkPayment(admin, started.id, { payments: provider.port }),
      checkPayment(admin, started.id, { payments: provider.port }),
      settleByReference(org.id, reference, { payments: provider.port }),
    ]);
    expect(results.every((r) => r?.status === "PAID")).toBe(true);
    const first = await orgRow();
    await checkPayment(admin, started.id, { payments: provider.port });
    expect((await orgRow()).paidUntil).toEqual(first.paidUntil);
    expect(await org.db.payment.count({ where: { invoiceNumber: { not: null } } })).toBe(1);
    const confirmations = await org.db.auditLog.count({
      where: { entity: "Payment", entityId: started.id, action: "UPDATE" },
    });
    expect(confirmations).toBe(1);
  });

  it("finishes a confirmation that stopped before the organisation was updated", async () => {
    const started = await pay();
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });
    await checkPayment(admin, started.id, { payments: provider.port });
    // As if the process died between the two writes.
    await reset({ status: "TRIALING", paidUntil: null });
    await checkPayment(admin, started.id, { payments: provider.port });
    expect((await orgRow()).status).toBe("ACTIVE");
  });

  it("a failed payment changes nothing on the organisation", async () => {
    const before = await orgRow();
    const started = await pay();
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "FAILED", message: "Insufficient funds" });
    const checked = await checkPayment(admin, started.id, { payments: provider.port });
    expect(checked).toMatchObject({ status: "FAILED", message: "Insufficient funds" });
    expect(await orgRow()).toEqual(before);
  });

  it("an abandoned payment changes nothing, and a late approval still counts", async () => {
    const before = await orgRow();
    const started = await pay();
    const later = new Date(Date.now() + ABANDON_AFTER_MS + 1000);
    const checked = await checkPayment(admin, started.id, { payments: provider.port, now: later });
    expect(checked.status).toBe("ABANDONED");
    expect(await orgRow()).toEqual(before);

    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });
    expect((await settleByReference(org.id, reference, { payments: provider.port }))?.status).toBe(
      "PAID",
    );
    expect((await orgRow()).status).toBe("ACTIVE");
  });

  it("does not confirm an amount other than the one asked for", async () => {
    const before = await orgRow();
    const started = await pay();
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED", amount: 100 });
    expect((await checkPayment(admin, started.id, { payments: provider.port })).status).toBe(
      "FAILED",
    );
    expect(await orgRow()).toEqual(before);
  });

  it("records a payment the provider could not take as failed, and changes nothing", async () => {
    const before = await orgRow();
    provider.down(true);
    const started = await pay();
    expect(started.status).toBe("FAILED");
    expect(started.message).toMatch(/could not be reached/);
    expect(await orgRow()).toEqual(before);
  });

  it("refuses a second payment while one waits for approval", async () => {
    await pay();
    expect((await caught(pay())).code).toBe("CONFLICT");
  });

  it("is for admins only", async () => {
    const err = await caught(
      startPayment(rep, { plan: "STARTER", phone: "0971234567" }, { payments: provider.port }),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(provider.asked).toHaveLength(0);
  });

  it("refuses Enterprise, a bad number, and more members than the plan allows", async () => {
    expect((await caught(pay("ENTERPRISE"))).code).toBe("VALIDATION");
    expect((await caught(pay("STARTER", "12345"))).code).toBe("VALIDATION");
    const extra = await Promise.all([1, 2, 3, 4].map((n) => org.user(`m${n}`, "REP")));
    try {
      const err = await caught(pay("STARTER"));
      expect(err.code).toBe("CONFLICT");
      expect(err.message).toMatch(/up to 5 active members/);
    } finally {
      await db.membership.deleteMany({ where: { userId: { in: extra.map((u) => u.id) } } });
      await db.user.deleteMany({ where: { id: { in: extra.map((u) => u.id) } } });
    }
    expect(provider.asked).toHaveLength(0);
  });
});

describe("paying is the way out of read-only", () => {
  it("a trial that has ended can pay, and is writable at once when the payment is confirmed", async () => {
    await reset({ trialEndsAt: new Date(Date.now() - DAY) });
    expect((await caught(assertOrganisationWritable(org.id))).code).toBe("FORBIDDEN");
    // Other writes stay refused while it waits.
    const write = caught(
      org.db.account.create({ data: { name: `${TAG} Acme`, sector: "RETAIL", ownerId: admin.id } }),
    );
    expect((await write).code).toBe("FORBIDDEN");

    const started = await pay();
    expect(started.status).toBe("PENDING");
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });
    await checkPayment(admin, started.id, { payments: provider.port });
    expect(await organisationAccessFor(org.id)).toBe("FULL");
  });

  it("an ACTIVE organisation whose paid month ran out past the grace period is read-only until it renews", async () => {
    const paidUntil = new Date(Date.now() - (PAYMENT_GRACE_DAYS + 1) * DAY);
    await reset({ status: "ACTIVE", paidUntil });
    expect(await organisationAccessFor(org.id)).toBe("READ_ONLY");
    expect((await getBilling(admin)).standing).toBe("LAPSED");

    const started = await pay();
    const payment = await paymentRow(started.id);
    expect(payment.kind).toBe("NEW");
    provider.set(payment.reference, { status: "SUCCEEDED" });
    await checkPayment(admin, started.id, { payments: provider.port });
    expect(await organisationAccessFor(org.id)).toBe("FULL");
    expect((await orgRow()).paidUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("an ACTIVE organisation in its grace period is still writable and renews from the old end", async () => {
    const paidUntil = new Date(Date.now() - DAY);
    await reset({ status: "ACTIVE", paidUntil });
    expect(await organisationAccessFor(org.id)).toBe("FULL");
    const started = await pay();
    const payment = await paymentRow(started.id);
    expect(payment).toMatchObject({ kind: "RENEWAL", periodStart: paidUntil });
  });
});

describe("the Billing tab", () => {
  it("lists every payment with amount, period, status and method, newest first", async () => {
    const first = await pay();
    const { reference } = await paymentRow(first.id);
    provider.set(reference, { status: "FAILED" });
    await checkPayment(admin, first.id, { payments: provider.port });
    await pay("GROWTH", "0961234567");

    const view = await getBilling(admin);
    expect(view.payments.map((p) => [p.plan, p.status, p.network])).toEqual([
      ["GROWTH", "PENDING", "MTN"],
      ["STARTER", "FAILED", "AIRTEL"],
    ]);
    expect(view.pending?.plan).toBe("GROWTH");
    expect(view.activeMembers).toBe(2);
    expect(view.quotes.STARTER).toMatchObject({ ok: true, amount: 90_000 });
    expect((await caught(getBilling(rep))).code).toBe("FORBIDDEN");
  });
});

describe("changing plan", () => {
  it("switches a running trial at once, audited", async () => {
    const audited = () =>
      org.db.auditLog.count({
        where: {
          entity: "Organisation",
          entityId: org.id,
          actorId: admin.id,
          after: { path: ["plan"], equals: "GROWTH" },
        },
      });
    const before = await audited();
    const result = await changePlan(admin, { plan: "GROWTH" });
    expect(result).toMatchObject({ effect: "NOW", plan: "GROWTH" });
    expect((await orgRow()).plan).toBe("GROWTH");
    expect(await audited()).toBe(before + 1);
  });

  it("schedules a cheaper plan for the renewal while a month runs, then the renewal is for it", async () => {
    const paidUntil = new Date(Date.now() + 10 * DAY);
    await reset({ status: "ACTIVE", plan: "GROWTH", paidUntil });
    expect(await changePlan(admin, { plan: "STARTER" })).toMatchObject({
      effect: "AT_RENEWAL",
      plan: "GROWTH",
      nextPlan: "STARTER",
    });
    // Still Growth until the month ends.
    expect((await orgRow()).plan).toBe("GROWTH");
    expect((await caught(pay("STARTER"))).message).toMatch(/when the paid month ends/);
    // Cancelled by choosing Growth again.
    expect(await changePlan(admin, { plan: "GROWTH" })).toMatchObject({
      effect: "CANCELLED",
      nextPlan: null,
    });
  });

  it("upgrades by paying, with the unused part of the month credited", async () => {
    // A Starter month paid 20 days ago.
    const start = new Date(Date.now() - 20 * DAY);
    const end = new Date(Date.now() + 10 * DAY);
    await reset({ status: "ACTIVE", plan: "STARTER", paidUntil: end });
    await org.db.payment.create({
      data: {
        reference: `${TAG}-old`,
        provider: "mock",
        kind: "NEW",
        plan: "STARTER",
        seats: 2,
        pricePerSeat: 45_000,
        amount: 90_000,
        method: "MOBILE_MONEY",
        accountMasked: "*******567",
        periodStart: start,
        periodEnd: end,
        status: "PAID",
        confirmedAt: start,
        invoiceNumber: `INV-${TAG}`,
      },
    });
    const started = await pay("GROWTH");
    const payment = await paymentRow(started.id);
    expect(payment.kind).toBe("UPGRADE");
    expect(payment.credit).toBeGreaterThanOrEqual(29_900);
    expect(payment.credit).toBeLessThanOrEqual(30_000);
    expect(payment.amount).toBe(190_000 - payment.credit);
    provider.set(payment.reference, { status: "SUCCEEDED" });
    await checkPayment(admin, started.id, { payments: provider.port });
    expect((await orgRow()).plan).toBe("GROWTH");
  });
});

describe("the provider's callback", () => {
  const secret = Buffer.from(`${TAG}-callback-secret`).toString("base64");
  const signed = (body: string) => {
    const id = "evt_1";
    const timestamp = String(Math.floor(Date.now() / 1000));
    return { id, timestamp, signature: signLipilaCallback(id, timestamp, body, secret) };
  };

  it("settles a payment by asking the provider, never on the callback's word", async () => {
    const started = await pay();
    const { reference } = await paymentRow(started.id);
    // The body says Successful, the provider still says Pending.
    const body = JSON.stringify({ referenceId: reference, status: "Successful", amount: 900 });
    const res = await handleLipilaCallback(
      { rawBody: body, headers: signed(body), slug: org.slug },
      { secret, deps: { payments: provider.port } },
    );
    expect(res).toEqual({ status: 200, body: { received: true, status: "PENDING" } });
    expect(provider.checks).toContain(reference);
    expect((await orgRow()).status).toBe("TRIALING");

    provider.set(reference, { status: "SUCCEEDED" });
    const again = await handleLipilaCallback(
      { rawBody: body, headers: signed(body), slug: org.slug },
      { secret, deps: { payments: provider.port } },
    );
    expect(again.body).toMatchObject({ status: "PAID" });
    expect((await orgRow()).status).toBe("ACTIVE");
    const logged = await org.db.integrationLog.count({
      where: { adapter: "PAYMENT", direction: "IN" },
    });
    expect(logged).toBeGreaterThanOrEqual(2);
  });

  it("refuses a bad signature or an unknown organisation, and changes nothing", async () => {
    const started = await pay();
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });
    const body = JSON.stringify({ referenceId: reference });
    const forged = await handleLipilaCallback(
      { rawBody: body, headers: { ...signed(body), signature: "v1,forged" }, slug: org.slug },
      { secret, deps: { payments: provider.port } },
    );
    expect(forged.status).toBe(401);
    const unknown = await handleLipilaCallback(
      { rawBody: body, headers: signed(body), slug: "no-such-org" },
      { secret, deps: { payments: provider.port } },
    );
    expect(unknown.status).toBe(401);
    expect(provider.checks).toHaveLength(0);
    expect((await paymentRow(started.id)).status).toBe("PENDING");
  });

  it("answers 404 for a payment the organisation does not have and 400 without a reference", async () => {
    const body = JSON.stringify({ referenceId: "BCRM-NOPE" });
    const res = await handleLipilaCallback(
      { rawBody: body, headers: signed(body), slug: org.slug },
      { secret, deps: { payments: provider.port } },
    );
    expect(res.status).toBe(404);
    const empty = await handleLipilaCallback(
      { rawBody: "{}", headers: signed("{}"), slug: org.slug },
      { secret, deps: { payments: provider.port } },
    );
    expect(empty.status).toBe(400);
  });
});
