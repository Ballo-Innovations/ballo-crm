import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createContract } from "@/modules/contracts/mutations";
import { prefillFor } from "@/modules/contracts/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createQuote,
  decideQuote,
  decideQuoteApproval,
  requestQuoteApproval,
  sendQuote,
  setDiscountLimits,
  updateQuote,
} from "./mutations";
import { getDiscountLimits, getQuotePanel } from "./queries";

// E15-05 against a real database: limits, request, approve, reject, self-approval and RBAC.
const TAG = `qa${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let rep: SessionUser;
let rep2: SessionUser;
let manager: SessionUser;
let manager2: SessionUser;
let admin: SessionUser;
let legal: SessionUser;
let accountId: string;
let dealId: string;

const NOW = new Date("2026-12-03T09:00:00.000Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const valid = { validUntil: "2026-12-20" };
/** One Colocation rack for a year (K24,000) with this much off by hand, in kwacha. */
const withOff = (kwacha: number) => ({
  ...valid,
  lines: [{ productCode: "COLO", quantity: "1", termMonths: "12", manualDiscount: String(kwacha) }],
});
const status = async (id: string) =>
  (await org.db.quote.findUniqueOrThrow({ where: { id } })).status;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  manager = await org.user("mgr", "MANAGER");
  manager2 = await org.user("mgr2", "MANAGER");
  admin = await org.user("adm", "ADMIN");
  legal = await org.user("legal", "LEGAL");
  await org.db.product.create({
    data: { code: "COLO", name: "Colocation rack", category: "Hosting", listPrice: 2_400_000 },
  });
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Racks`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "NEGOTIATE",
        closeDate: new Date("2030-06-30"),
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
});

describe("a rep over their limit", () => {
  let id: string;

  it("cannot send a quote with more off than their limit", async () => {
    // K4,800 off K24,000 is 20%; a rep may give 10%.
    id = (await createQuote(rep, dealId, withOff(4_800), { now: NOW })).id;
    const e = await caught(sendQuote(rep, id, { channel: "LINK" }, { now: NOW }));
    expect(e.code).toBe("CONFLICT");
    expect(e.message).toContain("20% is over your limit of 10%");
    expect(await status(id)).toBe("DRAFT");
    const panel = await getQuotePanel(rep, dealId, NOW);
    expect(panel.me).toMatchObject({ limitBps: 1_000, canApprove: false });
    expect(panel.quotes.find((q) => q.id === id)?.discountBps).toBe(2_000);
  });

  it("asks for approval with a reason; managers who can approve are told", async () => {
    const e = await caught(requestQuoteApproval(rep, id, { reason: " " }, { now: NOW }));
    expect(e.fields?.reason).toBe("Say why this discount is needed.");
    await requestQuoteApproval(rep, id, { reason: "Matching a rival's offer" }, { now: NOW });
    expect(await status(id)).toBe("PENDING_APPROVAL");
    const approval = await org.db.quoteApproval.findFirstOrThrow({ where: { quoteId: id } });
    expect(approval).toMatchObject({
      status: "PENDING",
      discountBps: 2_000,
      requestedById: rep.id,
    });
    const told = await org.db.notification.findMany({ where: { kind: "APPROVAL_REQUESTED" } });
    expect(told.map((n) => n.userId).sort()).toEqual([manager.id, manager2.id, admin.id].sort());
    expect(
      await org.db.auditLog.count({ where: { entity: "QuoteApproval", entityId: approval.id } }),
    ).toBe(1);
  });

  it("cannot send while it waits", async () => {
    const e = await caught(sendQuote(rep, id, { channel: "LINK" }, { now: NOW }));
    expect(e.message).toContain("waiting for a manager's approval");
  });

  it("only a manager or admin decides", async () => {
    for (const u of [rep, rep2, legal]) {
      expect(
        (await caught(decideQuoteApproval(u, id, { decision: "APPROVE" }, { now: NOW }))).code,
      ).toBe("FORBIDDEN");
    }
    expect(await status(id)).toBe("PENDING_APPROVAL");
  });

  it("a rejection needs a comment, goes back to draft and tells the rep", async () => {
    const e = await caught(decideQuoteApproval(manager, id, { decision: "REJECT" }, { now: NOW }));
    expect(e.fields?.comment).toBeTruthy();
    await decideQuoteApproval(
      manager,
      id,
      { decision: "REJECT", comment: "Try 15%" },
      { now: NOW },
    );
    expect(await status(id)).toBe("DRAFT");
    const a = await org.db.quoteApproval.findFirstOrThrow({ where: { quoteId: id } });
    expect(a).toMatchObject({ status: "REJECTED", comment: "Try 15%", decidedById: manager.id });
    expect(
      await org.db.notification.count({
        where: { userId: rep.id, title: { contains: "rejected" } },
      }),
    ).toBe(1);
  });

  it("approved, it can be sent; changed after approval, it needs approval again", async () => {
    await requestQuoteApproval(rep, id, { reason: "Matching a rival's offer" }, { now: NOW });
    await decideQuoteApproval(manager, id, { decision: "APPROVE", comment: "Fine" }, { now: NOW });
    expect(await status(id)).toBe("APPROVED");
    const panel = await getQuotePanel(rep, dealId, NOW);
    expect(panel.quotes.find((q) => q.id === id)?.approval).toMatchObject({
      status: "APPROVED",
      decidedBy: manager.name,
      comment: "Fine",
    });

    await updateQuote(rep, id, withOff(4_000), { now: NOW });
    expect(await status(id)).toBe("DRAFT");
    expect((await caught(sendQuote(rep, id, { channel: "LINK" }, { now: NOW }))).code).toBe(
      "CONFLICT",
    );

    // Changing it while it waits withdraws the request.
    await requestQuoteApproval(rep, id, { reason: "Still matching" }, { now: NOW });
    await updateQuote(rep, id, withOff(4_000), { now: NOW });
    expect(await status(id)).toBe("DRAFT");
    const latest = await org.db.quoteApproval.findFirstOrThrow({
      where: { quoteId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(latest).toMatchObject({
      status: "REJECTED",
      comment: "Withdrawn: the quote was changed.",
    });

    await requestQuoteApproval(rep, id, { reason: "Still matching" }, { now: NOW });
    await decideQuoteApproval(admin, id, { decision: "APPROVE" }, { now: NOW });
    const sent = await sendQuote(rep, id, { channel: "LINK" }, { now: NOW });
    expect(sent.status).toBe("SENT");

    // The buyer accepts; the contract can't then be made cheaper than the quote.
    await decideQuote(
      { token: sent.link.split("/quote/")[1], decision: "ACCEPT", name: "Ruth" },
      { now: NOW },
    );
    const template = await org.db.contractTemplate.create({
      data: {
        name: `${TAG} MSA`,
        body: "# MSA\n\n{{accountName}}: {{services}}, {{annualValue}} from {{startDate}} to {{endDate}}.",
      },
    });
    const p = await prefillFor(legal, accountId, dealId, NOW);
    expect(p?.values.annualValue).toBe("20000");
    const low = await caught(
      createContract(legal, {
        templateId: template.id,
        accountId,
        opportunityId: dealId,
        values: { ...p!.values, annualValue: "15000" },
      }),
    );
    expect(low.code).toBe("VALIDATION");
    expect(low.fields?.annualValue).toContain("K20,000");
    await createContract(legal, {
      templateId: template.id,
      accountId,
      opportunityId: dealId,
      values: p!.values,
    });
  });
});

describe("approvers", () => {
  it("cannot approve their own quote, nor above their own limit", async () => {
    // A manager gives 30%, over their own 20%.
    const id = (await createQuote(manager, dealId, withOff(7_200), { now: NOW })).id;
    await requestQuoteApproval(manager, id, { reason: "Strategic logo" }, { now: NOW });
    const self = await caught(
      decideQuoteApproval(manager, id, { decision: "APPROVE" }, { now: NOW }),
    );
    expect(self.code).toBe("FORBIDDEN");
    expect(self.message).toContain("your own quote");
    const over = await caught(
      decideQuoteApproval(manager2, id, { decision: "APPROVE" }, { now: NOW }),
    );
    expect(over.message).toContain("over your own limit");
    // Only those who could approve it are told: the admin, not the other manager.
    const told = await org.db.notification.findMany({
      where: { kind: "APPROVAL_REQUESTED", title: { contains: "30%" } },
    });
    expect(told.map((n) => n.userId)).toEqual([admin.id]);
    await decideQuoteApproval(admin, id, { decision: "APPROVE" }, { now: NOW });
    expect(await status(id)).toBe("APPROVED");
  });

  it("a quote within the limit needs no approval", async () => {
    const id = (await createQuote(rep, dealId, withOff(1_000), { now: NOW })).id;
    expect((await caught(requestQuoteApproval(rep, id, { reason: "x" }, { now: NOW }))).code).toBe(
      "CONFLICT",
    );
    expect((await sendQuote(rep, id, { channel: "LINK" }, { now: NOW })).status).toBe("SENT");
  });
});

describe("limits in Settings", () => {
  it("only an admin sets them, audited, and they apply at once", async () => {
    const form = {
      ADMIN: "100",
      MANAGER: "20",
      REP: "25",
      MARKETING: "0",
      LEGAL: "0",
      READONLY: "0",
    };
    expect((await caught(setDiscountLimits(manager, form))).code).toBe("FORBIDDEN");
    const bad = await caught(setDiscountLimits(admin, { ...form, REP: "120" }));
    expect(bad.fields?.REP).toBeTruthy();
    await setDiscountLimits(admin, form);
    const rows = await getDiscountLimits(admin);
    expect(rows.find((r) => r.role === "REP")).toMatchObject({ maxBps: 2_500, isDefault: false });
    expect(await org.db.auditLog.count({ where: { entity: "DiscountLimit" } })).toBe(1);
    const id = (await createQuote(rep, dealId, withOff(4_800), { now: NOW })).id;
    expect((await sendQuote(rep, id, { channel: "LINK" }, { now: NOW })).status).toBe("SENT");
  });
});
