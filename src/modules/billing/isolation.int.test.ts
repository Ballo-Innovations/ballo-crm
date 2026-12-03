import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { PaymentProviderState } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { checkPayment, settleByReference, startPayment, type PaymentsPort } from "./mutations";
import { getBilling } from "./queries";

// ADR-005: one organisation's payments are invisible to another, and a payment of A cannot be
// settled through B (by an admin of B or by a callback naming B), so B can never be made ACTIVE
// by A's money.
const TAG = `bi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const succeeding: PaymentsPort = {
  provider: "mock",
  async collectMobileMoney(req) {
    return { ok: true, data: { reference: req.reference, status: "PENDING" }, logId: null };
  },
  async checkStatus(reference) {
    const data: PaymentProviderState = { reference, status: "SUCCEEDED" };
    return { ok: true, data, logId: null };
  },
};

let orgA: TestOrg;
let orgB: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let paymentA: { id: string; reference: string };

beforeAll(async () => {
  orgA = await createTestOrg(`${TAG}a`);
  orgB = await createTestOrg(`${TAG}b`);
  for (const org of [orgA, orgB]) {
    await db.organisation.update({
      where: { id: org.id },
      data: { status: "TRIALING", plan: "STARTER", trialEndsAt: new Date(Date.now() + 86_400_000) },
    });
  }
  adminA = await orgA.user("admin", "ADMIN");
  adminB = await orgB.user("admin", "ADMIN");
  const pending: PaymentsPort = {
    ...succeeding,
    checkStatus: async (reference) => ({
      ok: true,
      data: { reference, status: "PENDING" },
      logId: null,
    }),
  };
  const started = await startPayment(
    adminA,
    { plan: "STARTER", phone: "0971234567" },
    { payments: pending, appUrl: null },
  );
  paymentA = await orgA.db.payment.findUniqueOrThrow({
    where: { id: started.id },
    select: { id: true, reference: true },
  });
}, 120_000);

afterAll(async () => {
  await orgA?.remove();
  await orgB?.remove();
  await db.$disconnect();
});

describe("billing isolation", () => {
  it("B's Billing tab lists none of A's payments", async () => {
    expect((await getBilling(adminB)).payments).toEqual([]);
    expect((await getBilling(adminA)).payments.map((p) => p.id)).toEqual([paymentA.id]);
  });

  it("an admin of B cannot check A's payment", async () => {
    expect((await caught(checkPayment(adminB, paymentA.id, { payments: succeeding }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await orgA.db.payment.findUniqueOrThrow({ where: { id: paymentA.id } })).status).toBe(
      "PENDING",
    );
  });

  it("a callback naming B cannot settle A's payment or make B active", async () => {
    expect(
      await settleByReference(orgB.id, paymentA.reference, { payments: succeeding }),
    ).toBeNull();
    const b = await db.organisation.findUniqueOrThrow({ where: { id: orgB.id } });
    expect(b.status).toBe("TRIALING");
    expect(b.paidUntil).toBeNull();
    expect((await orgA.db.payment.findUniqueOrThrow({ where: { id: paymentA.id } })).status).toBe(
      "PENDING",
    );
  });

  it("the tenant client of B does not see A's payment by id or by reference", async () => {
    expect(await orgB.db.payment.findUnique({ where: { id: paymentA.id } })).toBeNull();
    expect(
      await orgB.db.payment.findUnique({ where: { reference: paymentA.reference } }),
    ).toBeNull();
    expect(await orgB.db.payment.count()).toBe(0);
  });
});
