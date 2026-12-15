import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createQuote,
  decideQuoteApproval,
  deleteQuote,
  requestQuoteApproval,
  setDiscountLimits,
  openPublicQuote,
  reviseQuote,
  sendQuote,
  updateQuote,
} from "./mutations";
import { getDiscountLimits, getQuotePanel, getQuoteForPdf } from "./queries";

// ADR-005 for E15-04: a second organisation cannot see, change or be matched against quotes.
const TAG = `qi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let dealA: string;
let dealB: string;
let quoteA: string;
let tokenA: string;

const NOW = new Date("2026-12-03T09:00:00.000Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

async function seed(org: TestOrg, owner: SessionUser, price: number) {
  await org.db.product.create({
    data: { code: "FIBRE", name: `${org.slug} fibre`, category: "Connectivity", listPrice: price },
  });
  const account = await org.db.account.create({
    data: { name: `${org.slug} Kafue Foods`, sector: "RETAIL", ownerId: owner.id },
  });
  const deal = await org.db.opportunity.create({
    data: {
      name: `${org.slug} Racks`,
      accountId: account.id,
      ownerId: owner.id,
      amount: 1,
      closeDate: new Date("2030-06-30"),
    },
  });
  return deal.id;
}

const line = [{ productCode: "FIBRE", quantity: "1", termMonths: "12" }];

beforeAll(async () => {
  a = await createTestOrg(TAG);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("adm", "ADMIN");
  adminB = await b.user("adm", "ADMIN");
  dealA = await seed(a, adminA, 1_200_000);
  dealB = await seed(b, adminB, 9_900_000);
  quoteA = (
    await createQuote(adminA, dealA, { lines: line, validUntil: "2026-12-20" }, { now: NOW })
  ).id;
  const sent = await sendQuote(adminA, quoteA, { channel: "LINK" }, { now: NOW });
  tokenA = sent.link.split("/quote/")[1];
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("quotes across organisations", () => {
  it("B cannot see A's quotes, deal or PDF", async () => {
    expect((await caught(getQuotePanel(adminB, dealA, NOW))).code).toBe("NOT_FOUND");
    expect(await getQuoteForPdf(adminB, quoteA)).toBeNull();
    expect(await b.db.quote.count()).toBe(0);
  });

  it("B cannot change, send, revise or delete A's quote", async () => {
    // One at a time: a call started before its turn would be refused with nobody listening yet.
    for (const attempt of [
      () => updateQuote(adminB, quoteA, { lines: line, validUntil: "2026-12-20" }, { now: NOW }),
      () => sendQuote(adminB, quoteA, { channel: "LINK" }, { now: NOW }),
      () => reviseQuote(adminB, quoteA, { now: NOW }),
      () => deleteQuote(adminB, quoteA),
    ]) {
      expect((await caught(attempt())).code).toBe("NOT_FOUND");
    }
    expect((await a.db.quote.findUniqueOrThrow({ where: { id: quoteA } })).status).toBe("SENT");
  });

  it("B cannot quote on A's deal, and B's catalogue prices only B's quotes", async () => {
    expect(
      (
        await caught(
          createQuote(adminB, dealA, { lines: line, validUntil: "2026-12-20" }, { now: NOW }),
        )
      ).code,
    ).toBe("NOT_FOUND");
    const own = await createQuote(
      adminB,
      dealB,
      { lines: line, validUntil: "2026-12-20" },
      { now: NOW },
    );
    expect(own.total).toBe(9_900_000);
    // Numbers are per organisation: B's first quote is number 1 whatever A has issued.
    expect(own.number).toBe(1);
  });

  it("A's public link shows A's quote only, with A's prices and name", async () => {
    const view = await openPublicQuote(tokenA, { now: NOW });
    if (view.state === "unavailable") throw new Error("A's link should open");
    expect(view.total).toBe(1_200_000);
    expect(view.sellerName).toBe(`${TAG} Org`);
    expect(await b.db.notification.count()).toBe(0);
  });

  it("B cannot ask for or decide approval on A's quotes, and B's limits stay B's (E15-05)", async () => {
    expect(
      (await caught(requestQuoteApproval(adminB, quoteA, { reason: "x" }, { now: NOW }))).code,
    ).toBe("NOT_FOUND");
    expect(
      (await caught(decideQuoteApproval(adminB, quoteA, { decision: "APPROVE" }, { now: NOW })))
        .code,
    ).toBe("NOT_FOUND");
    await setDiscountLimits(adminB, {
      ADMIN: "0",
      MANAGER: "0",
      REP: "0",
      MARKETING: "0",
      LEGAL: "0",
      READONLY: "0",
    });
    expect((await getDiscountLimits(adminB)).every((r) => r.maxBps === 0)).toBe(true);
    expect((await getDiscountLimits(adminA)).find((r) => r.role === "ADMIN")?.maxBps).toBe(10_000);
    expect(await a.db.discountLimit.count()).toBe(0);
  });
});
