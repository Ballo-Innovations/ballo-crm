import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createAccount } from "@/modules/accounts/mutations";
import { handleLipilaCallback } from "@/modules/billing/webhook";
import type { MobileMoneyCollection, PaymentProviderState } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  checkCollection,
  createPledge,
  deleteManualPayment,
  deletePledge,
  recordPayment,
  requestCollection,
  setPledgeStatus,
  settleCollectionByReference,
  updatePledge,
  type PaymentsPort,
} from "./mutations";
import {
  getPaymentsView,
  getPledge,
  listPaymentsForAccounting,
  listPaymentsForExport,
} from "./queries";

// E21-15: pledges and recurring payments, mobile money collection through the payments adapter
// (a scripted provider here, never a live call), receipts, statements and isolation.
const TAG = `pay${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const NOW = new Date("2026-03-10T09:00:00.000Z");
const NO_SIGNATURE = { id: null, timestamp: null, signature: null };

function fakeProvider() {
  const asked: MobileMoneyCollection[] = [];
  const states = new Map<string, Partial<PaymentProviderState>>();
  const port: PaymentsPort = {
    provider: "mock",
    async collectMobileMoney(req) {
      asked.push(req);
      states.set(req.reference, { status: "PENDING" });
      return {
        ok: true,
        data: { reference: req.reference, status: "PENDING", providerRef: "LP-1" },
        logId: null,
      };
    },
    async checkStatus(reference) {
      const state = states.get(reference) ?? { status: "PENDING" };
      return { ok: true, data: { reference, status: "PENDING", ...state }, logId: null };
    },
  };
  return {
    port,
    asked,
    set: (reference: string, state: Partial<PaymentProviderState>) => states.set(reference, state),
  };
}

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let farRep: SessionUser;
let viewer: SessionUser;
let otherAdmin: SessionUser;
let household = "";
let provider: ReturnType<typeof fakeProvider>;

const deps = () => ({ payments: provider.port, now: NOW, appUrl: "https://crm.test" });
const pledgeInput = (over: Record<string, unknown> = {}) => ({
  accountId: household,
  purpose: "Building fund",
  amount: "500",
  frequency: "MONTHLY",
  startDate: "2026-03-10",
  phone: "0971234567",
  ...over,
});
const paymentRow = (id: string) => org.db.customerPayment.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP", `${TAG}-a`);
  farRep = await org.user("far", "REP", `${TAG}-b`);
  viewer = await org.user("viewer", "READONLY");
  otherAdmin = await other.user("admin", "ADMIN");
  household = (
    await createAccount(rep, {
      name: `${TAG} Banda household`,
      sector: "RETAIL",
      tier: "TIER2",
      lifecycle: "ACTIVE",
    })
  ).id;
}, 120_000);

beforeEach(async () => {
  provider = fakeProvider();
  await org.db.customerPayment.deleteMany({});
  await org.db.pledge.deleteMany({});
});

afterAll(async () => {
  await org?.remove();
  await other?.remove();
  await db.$disconnect();
});

describe("pledges", () => {
  it("is added in minor units, due from its start date, with the number kept normalised", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const row = await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } });
    expect(row).toMatchObject({
      accountId: household,
      purpose: "Building fund",
      amount: 50_000,
      frequency: "MONTHLY",
      status: "ACTIVE",
      phone: "260971234567",
    });
    expect(row.nextDueAt).toEqual(new Date("2026-03-10T00:00:00.000Z"));
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Pledge", entityId: pledge.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
  });

  it("says what is wrong with a blank purpose, a zero amount or a bad number", async () => {
    const err = await caught(
      createPledge(rep, pledgeInput({ purpose: " ", amount: "0", phone: "12345" })),
    );
    expect(err.code).toBe("VALIDATION");
    expect(Object.keys(err.fields ?? {}).sort()).toEqual(["amount", "phone", "purpose"]);
  });

  it("is for whoever may edit the account: not a read-only user, not another team's rep", async () => {
    expect((await caught(createPledge(viewer, pledgeInput()))).code).toBe("FORBIDDEN");
    expect((await caught(createPledge(farRep, pledgeInput()))).code).toBe("NOT_FOUND");
    const pledge = await createPledge(rep, pledgeInput());
    expect(await getPledge(farRep, pledge.id)).toBeNull();
    expect((await getPledge(viewer, pledge.id))?.canEdit).toBe(false);
  });

  it("changes, keeps the number on file when the form leaves it blank, pauses and ends", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    await updatePledge(rep, pledge.id, {
      purpose: "Roof fund",
      amount: "750",
      frequency: "QUARTERLY",
      nextDueAt: "2026-04-01",
      phone: null,
    });
    const changed = await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } });
    expect(changed).toMatchObject({
      purpose: "Roof fund",
      amount: 75_000,
      frequency: "QUARTERLY",
      phone: "260971234567",
    });
    expect((await setPledgeStatus(rep, pledge.id, "PAUSED")).status).toBe("PAUSED");
    const ended = await setPledgeStatus(rep, pledge.id, "ENDED");
    expect(ended.status).toBe("ENDED");
    expect(
      (await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } })).nextDueAt,
    ).toBeNull();
  });

  it("is deleted only while nothing was ever paid or requested against it", async () => {
    const unused = await createPledge(rep, pledgeInput());
    await deletePledge(rep, unused.id);
    expect(await org.db.pledge.count({ where: { id: unused.id } })).toBe(0);

    const used = await createPledge(rep, pledgeInput());
    await recordPayment(
      rep,
      { pledgeId: used.id, method: "CASH", paidOn: "2026-03-09" },
      { now: NOW },
    );
    expect((await caught(deletePledge(rep, used.id))).code).toBe("CONFLICT");
  });
});

describe("collecting by mobile money", () => {
  it("asks the provider on the pledge's number and records the request as pending", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const started = await requestCollection(rep, { pledgeId: pledge.id }, deps());
    expect(started.status).toBe("PENDING");
    expect(provider.asked).toHaveLength(1);
    expect(provider.asked[0]).toMatchObject({
      currency: "ZMW",
      accountNumber: "260971234567",
      callbackUrl: `https://crm.test/api/v1/webhooks/lipila?org=${org.slug}`,
    });
    const row = await paymentRow(started.id);
    expect(row).toMatchObject({
      status: "PENDING",
      pledgeId: pledge.id,
      accountId: household,
      amount: 50_000,
      purpose: "Building fund",
      method: "MOBILE_MONEY",
      provider: "mock",
      receiptNumber: null,
    });
    // The full number is not kept on the payment.
    expect(row.accountMasked).toBe("*********567");
    expect(JSON.stringify(row)).not.toContain("260971234567");
  });

  it("allows one request at a time per pledge", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    await requestCollection(rep, { pledgeId: pledge.id }, deps());
    const again = await caught(requestCollection(rep, { pledgeId: pledge.id }, deps()));
    expect(again.code).toBe("CONFLICT");
    expect(provider.asked).toHaveLength(1);
  });

  it("refuses an amount with ngwee and a request with no number", async () => {
    const pledge = await createPledge(rep, pledgeInput({ phone: null }));
    const noPhone = await caught(requestCollection(rep, { pledgeId: pledge.id }, deps()));
    expect(noPhone.code).toBe("VALIDATION");
    expect(noPhone.fields).toHaveProperty("phone");
    const ngwee = await caught(
      requestCollection(
        rep,
        { pledgeId: pledge.id, amount: "250.50", phone: "0971234567" },
        deps(),
      ),
    );
    expect(ngwee.code).toBe("VALIDATION");
    expect(ngwee.fields).toHaveProperty("amount");
    expect(provider.asked).toHaveLength(0);
  });

  it("confirms once the provider says so: a receipt, and the pledge moves on one period", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const started = await requestCollection(rep, { pledgeId: pledge.id }, deps());
    const { reference } = await paymentRow(started.id);

    expect((await checkCollection(rep, started.id, deps())).status).toBe("PENDING");
    provider.set(reference, { status: "SUCCEEDED" });
    const done = await checkCollection(rep, started.id, deps());
    expect(done.status).toBe("PAID");
    expect(done.receiptNumber).toBe("RCT-2026-0001");
    const after = await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } });
    expect(after.nextDueAt).toEqual(new Date("2026-04-10T00:00:00.000Z"));
    expect(after.status).toBe("ACTIVE");
  });

  it("confirms once, however many checks and callbacks arrive", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const started = await requestCollection(rep, { pledgeId: pledge.id }, deps());
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });

    const results = await Promise.all([
      checkCollection(rep, started.id, deps()),
      checkCollection(rep, started.id, deps()),
      settleCollectionByReference(org.id, reference, deps()),
    ]);
    expect(results.every((r) => r?.status === "PAID")).toBe(true);
    expect(await org.db.customerPayment.count({ where: { receiptNumber: { not: null } } })).toBe(1);
    const after = await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } });
    expect(after.nextDueAt).toEqual(new Date("2026-04-10T00:00:00.000Z"));
  });

  it("records a decline with its reason and leaves the pledge due", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const started = await requestCollection(rep, { pledgeId: pledge.id }, deps());
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "FAILED" });
    const done = await checkCollection(rep, started.id, deps());
    expect(done.status).toBe("FAILED");
    expect(done.message).toBeTruthy();
    const after = await org.db.pledge.findUniqueOrThrow({ where: { id: pledge.id } });
    expect(after.nextDueAt).toEqual(new Date("2026-03-10T00:00:00.000Z"));
    // A failed request does not block the next one.
    expect((await requestCollection(rep, { pledgeId: pledge.id }, deps())).status).toBe("PENDING");
  });

  it("settles from the provider's callback, which finds a customer payment by its reference", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const started = await requestCollection(rep, { pledgeId: pledge.id }, deps());
    const { reference } = await paymentRow(started.id);
    provider.set(reference, { status: "SUCCEEDED" });
    const res = await handleLipilaCallback(
      {
        rawBody: JSON.stringify({ referenceId: reference }),
        headers: NO_SIGNATURE,
        slug: org.slug,
      },
      { now: NOW, deps: { payments: provider.port } },
    );
    expect(res.status).toBe(200);
    expect((await paymentRow(started.id)).status).toBe("PAID");
    // The same reference sent to another organisation's address finds nothing.
    const wrong = await handleLipilaCallback(
      {
        rawBody: JSON.stringify({ referenceId: reference }),
        headers: NO_SIGNATURE,
        slug: other.slug,
      },
      { now: NOW, deps: { payments: provider.port } },
    );
    expect(wrong.status).toBe(404);
  });
});

describe("payments recorded by hand", () => {
  it("is paid at once with the next receipt number, and counts against the pledge", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const first = await recordPayment(
      rep,
      { pledgeId: pledge.id, method: "CASH", paidOn: "2026-03-09" },
      { now: NOW },
    );
    const second = await recordPayment(
      rep,
      {
        accountId: household,
        purpose: "Offering",
        amount: "120.50",
        method: "BANK",
        paidOn: "2026-03-10",
      },
      { now: NOW },
    );
    expect(first).toMatchObject({ status: "PAID", receiptNumber: "RCT-2026-0001" });
    expect(second).toMatchObject({ status: "PAID", receiptNumber: "RCT-2026-0002" });
    expect(await paymentRow(second.id)).toMatchObject({
      amount: 12_050,
      method: "BANK",
      provider: "manual",
      pledgeId: null,
    });
    const detail = await getPledge(rep, pledge.id, NOW);
    expect(detail).toMatchObject({ paid: 50_000, payments: 1 });
    expect(detail?.history).toHaveLength(1);
    expect(detail?.nextDueAt).toEqual(new Date("2026-04-10T00:00:00.000Z"));
  });

  it("refuses a date in the future, and a payment with nothing to say what it is", async () => {
    const future = await caught(
      recordPayment(
        rep,
        {
          accountId: household,
          purpose: "Offering",
          amount: "10",
          method: "CASH",
          paidOn: "2026-03-12",
        },
        { now: NOW },
      ),
    );
    expect(future.code).toBe("VALIDATION");
    expect(future.fields).toHaveProperty("paidOn");
    const bare = await caught(
      recordPayment(
        rep,
        { accountId: household, method: "CASH", paidOn: "2026-03-09" },
        { now: NOW },
      ),
    );
    expect(bare.code).toBe("VALIDATION");
  });

  it("can be removed when recorded by mistake; a mobile money payment cannot", async () => {
    const manual = await recordPayment(
      rep,
      {
        accountId: household,
        purpose: "Offering",
        amount: "10",
        method: "CASH",
        paidOn: "2026-03-09",
      },
      { now: NOW },
    );
    await deleteManualPayment(rep, manual.id);
    expect(await org.db.customerPayment.count({ where: { id: manual.id } })).toBe(0);

    const pledge = await createPledge(rep, pledgeInput());
    const mobile = await requestCollection(rep, { pledgeId: pledge.id }, deps());
    expect((await caught(deleteManualPayment(rep, mobile.id))).code).toBe("CONFLICT");
    expect((await caught(deleteManualPayment(viewer, manual.id))).code).toBe("FORBIDDEN");
  });
});

describe("the payments page and isolation", () => {
  it("shows totals, pledges and payments to who may see the account, and a statement per account", async () => {
    const pledge = await createPledge(rep, pledgeInput({ startDate: "2026-03-20" }));
    await recordPayment(
      rep,
      {
        accountId: household,
        purpose: "Offering",
        amount: "100",
        method: "CASH",
        paidOn: "2026-03-05",
      },
      { now: NOW },
    );
    const params = { tab: "pledges" as const, q: "", page: 1, account: null };
    const view = await getPaymentsView(rep, params, NOW);
    expect(view.pledges.map((p) => p.id)).toEqual([pledge.id]);
    expect(view.pledges[0]).toMatchObject({ due: "upcoming", phoneMasked: "*********567" });
    expect(view.totals.collectedThisMonth).toBe(10_000);
    expect(view.totals.dueThisMonth).toEqual({ count: 1, amount: 50_000 });
    expect(view.canAdd).toBe(true);

    const received = await getPaymentsView(rep, { ...params, tab: "payments" }, NOW);
    expect(received.payments.map((p) => p.purpose)).toEqual(["Offering"]);
    expect(
      (await getPaymentsView(rep, { ...params, tab: "payments", q: "nothing here" }, NOW)).total,
    ).toBe(0);

    const statement = await getPaymentsView(rep, { ...params, account: household }, NOW);
    expect(statement.statement).toMatchObject({ paid: 10_000, pending: 0 });
    expect((await listPaymentsForExport(rep, { q: "", account: household })).length).toBe(1);
    // E21-21: the accounting files hold the money that was received, for accounts the person
    // may open.
    const receivedRows = await listPaymentsForAccounting(rep, { q: "", account: household });
    expect(receivedRows).toHaveLength(1);
    expect(receivedRows[0]).toMatchObject({ amount: 10_000, purpose: "Offering" });
    expect(receivedRows[0]!.date).toBeInstanceOf(Date);
    expect(await listPaymentsForAccounting(farRep, { q: "", account: null })).toEqual([]);

    // Another team's rep sees none of it; a read-only user sees it but cannot add.
    const far = await getPaymentsView(farRep, params, NOW);
    expect(far.pledges).toEqual([]);
    expect(far.totals.collectedThisMonth).toBe(0);
    expect((await getPaymentsView(viewer, params, NOW)).canAdd).toBe(false);
  });

  it("names the next payment still to fall due, from what the person may see", async () => {
    // Page review: a quiet month says what comes next instead of showing zeros.
    const later = await createPledge(
      rep,
      pledgeInput({ purpose: "Roof appeal", startDate: "2026-04-15" }),
    );
    const sooner = await createPledge(rep, pledgeInput({ startDate: "2026-03-20" }));
    const params = { tab: "pledges" as const, q: "", page: 1, account: null };
    expect((await getPaymentsView(rep, params, NOW)).next).toEqual({
      id: sooner.id,
      purpose: "Building fund",
      account: `${TAG} Banda household`,
      amount: 50_000,
      dueAt: new Date("2026-03-20T00:00:00.000Z"),
    });
    // A paused one is not coming in; the one after it is next.
    await setPledgeStatus(rep, sooner.id, "PAUSED");
    expect((await getPaymentsView(rep, params, NOW)).next?.id).toBe(later.id);
    expect((await getPaymentsView(rep, { ...params, account: household }, NOW)).next?.id).toBe(
      later.id,
    );
    // Another team's rep may not open the account, so nothing is named.
    expect((await getPaymentsView(farRep, params, NOW)).next).toBeNull();
    expect((await getPaymentsView(otherAdmin, params, NOW)).next).toBeNull();
  });

  it("keeps one organisation's pledges and payments out of another's", async () => {
    const pledge = await createPledge(rep, pledgeInput());
    const paid = await recordPayment(
      rep,
      { pledgeId: pledge.id, method: "CASH", paidOn: "2026-03-09" },
      { now: NOW },
    );
    expect(await getPledge(otherAdmin, pledge.id)).toBeNull();
    const params = { tab: "payments" as const, q: "", page: 1, account: null };
    expect((await getPaymentsView(otherAdmin, params, NOW)).total).toBe(0);
    expect((await caught(updatePledge(otherAdmin, pledge.id, pledgeInput()))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(deleteManualPayment(otherAdmin, paid.id))).code).toBe("NOT_FOUND");
    expect(
      (
        await caught(
          recordPayment(
            otherAdmin,
            { pledgeId: pledge.id, method: "CASH", paidOn: "2026-03-09" },
            { now: NOW },
          ),
        )
      ).code,
    ).toBe("NOT_FOUND");
    expect(await other.db.customerPayment.count({})).toBe(0);
    expect(admin.organisationId).toBe(org.id);
  });
});
