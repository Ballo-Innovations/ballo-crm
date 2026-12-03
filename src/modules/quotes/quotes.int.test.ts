import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createContract } from "@/modules/contracts/mutations";
import { prefillFor } from "@/modules/contracts/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createQuote,
  decideQuote,
  deleteQuote,
  openPublicQuote,
  reviseQuote,
  sendQuote,
  updateQuote,
} from "./mutations";
import { getQuotePanel } from "./queries";
import { hashToken } from "./token";

// E15-04 against a real database: build, send, view, accept, decline, versions and expiry.
const TAG = `qt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let legal: SessionUser;
let accountId: string;
let dealId: string;
let contactId: string;

const NOW = new Date("2026-12-03T09:00:00.000Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const sent: { to: string; text: string }[] = [];
const texts: { to: string; body: string }[] = [];
const email = {
  send: async (msg: { to: string; subject: string; text?: string }) => {
    sent.push({ to: msg.to, text: msg.text ?? "" });
    return { ok: true as const, data: { messageId: `m${sent.length}` }, logId: null };
  },
};
const sms = {
  send: async (to: string, body: string) => {
    texts.push({ to, body });
    return {
      ok: true as const,
      data: { id: `s${texts.length}`, status: "SENT" as const },
      logId: null,
    };
  },
};
const tokenOf = (link: string) => link.split("/quote/")[1];

beforeAll(async () => {
  org = await createTestOrg(TAG, `${TAG} Luangwa Networks`);
  rep = await org.user("rep", "REP");
  otherRep = await org.user("rep2", "REP");
  manager = await org.user("mgr", "MANAGER");
  legal = await org.user("legal", "LEGAL");
  for (const [code, name, listPrice, setupFee] of [
    ["FIBRE", "Fibre 100", 1_200_000, 50_000],
    ["COLO", "Colocation rack", 2_400_000, 0],
  ] as const) {
    await org.db.product.create({
      data: { code, name, category: "Connectivity", listPrice, setupFee },
    });
  }
  // 10% off for 24 months or more on fibre.
  await org.db.priceRule.create({
    data: { productCode: "FIBRE", kind: "TERM", config: { steps: [{ minMonths: 24, bps: 1000 }] } },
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
        stage: "PROPOSE",
        closeDate: new Date("2030-06-30"),
      },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: {
        accountId,
        firstName: "Ruth",
        lastName: "Phiri",
        email: "ruth@kafue.example",
        phone: "+260971000111",
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
});

const lines = [
  { productCode: "FIBRE", quantity: "2", termMonths: "24", manualDiscount: "100" },
  { productCode: "COLO", quantity: "1", termMonths: "12" },
];

describe("building a quote", () => {
  let id: string;

  it("prices the lines on the server, totals equal the sum of the lines, audited", async () => {
    const q = await createQuote(
      rep,
      dealId,
      { lines, validUntil: "2026-12-20", notes: "Net 30" },
      { now: NOW },
    );
    id = q.id;
    expect(q.status).toBe("DRAFT");
    expect(q.version).toBe(1);
    const saved = await org.db.quote.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    // Fibre: 2 x 12,000 x 2 years = 4,800,000; 10% term off = 480,000; K100 by hand; + 50,000 setup.
    const fibre = saved.lines.find((l) => l.productCode === "FIBRE")!;
    expect(fibre.listTotal).toBe(4_800_000);
    expect(fibre.ruleDiscount).toBe(480_000);
    expect(fibre.manualDiscount).toBe(10_000);
    expect(fibre.setupFee).toBe(50_000);
    expect(fibre.total).toBe(4_800_000 - 480_000 - 10_000 + 50_000);
    expect(fibre.appliedRules).toEqual([
      expect.objectContaining({ kind: "TERM", amount: 480_000 }),
    ]);
    expect(saved.total).toBe(saved.lines.reduce((s, l) => s + l.total, 0));
    expect(saved.listTotal).toBe(4_800_000 + 2_400_000);
    expect(saved.discountTotal).toBe(490_000);
    expect(saved.setupTotal).toBe(50_000);
    expect(saved.number).toBeGreaterThan(0);
    expect(
      await org.db.auditLog.count({ where: { entity: "Quote", entityId: id, action: "CREATE" } }),
    ).toBe(1);
  });

  it("numbers the next quote one higher", async () => {
    const first = await org.db.quote.findUniqueOrThrow({ where: { id } });
    const next = await createQuote(
      rep,
      dealId,
      { lines: [lines[1]], validUntil: "2026-12-20" },
      { now: NOW },
    );
    expect(next.number).toBe(first.number + 1);
    await deleteQuote(rep, next.id);
    expect(await org.db.quote.count({ where: { id: next.id } })).toBe(0);
  });

  it("refuses a product not in the catalogue, no lines, and a date in the past", async () => {
    const e1 = await caught(
      createQuote(
        rep,
        dealId,
        {
          lines: [{ productCode: "NOPE", quantity: "1", termMonths: "12" }],
          validUntil: "2026-12-20",
        },
        { now: NOW },
      ),
    );
    expect(e1.code).toBe("VALIDATION");
    expect(e1.fields?.["lines.0.productCode"]).toBeTruthy();
    const e2 = await caught(
      createQuote(rep, dealId, { lines: [], validUntil: "2026-12-20" }, { now: NOW }),
    );
    expect(e2.fields?.lines).toBe("Add at least one product.");
    const e3 = await caught(
      createQuote(rep, dealId, { lines, validUntil: "2026-12-01" }, { now: NOW }),
    );
    expect(e3.fields?.validUntil).toBeTruthy();
  });

  it("only the deal's owner or a manager changes its quotes", async () => {
    const e = await caught(
      updateQuote(otherRep, id, { lines, validUntil: "2026-12-20" }, { now: NOW }),
    );
    expect(["FORBIDDEN", "NOT_FOUND"]).toContain(e.code);
    await updateQuote(
      manager,
      id,
      { lines, validUntil: "2026-12-21", notes: "Net 30" },
      { now: NOW },
    );
    const saved = await org.db.quote.findUniqueOrThrow({ where: { id } });
    expect(saved.validUntil.toISOString()).toBe("2026-12-21T00:00:00.000Z");
  });

  it("shows on the deal's panel with the catalogue and contacts", async () => {
    const panel = await getQuotePanel(rep, dealId, NOW);
    expect(panel.quotes.map((q) => q.id)).toContain(id);
    expect(panel.products.map((p) => p.code).sort()).toEqual(["COLO", "FIBRE"]);
    expect(panel.contacts[0]).toMatchObject({ name: "Ruth Phiri", email: "ruth@kafue.example" });
    expect(panel.canEdit).toBe(true);
    expect(panel.canContract).toBe(false);
    expect((await getQuotePanel(legal, dealId, NOW)).canContract).toBe(true);
  });
});

describe("sending, viewing and accepting", () => {
  let id: string;
  let token: string;

  beforeAll(async () => {
    id = (await createQuote(rep, dealId, { lines, validUntil: "2026-12-20" }, { now: NOW })).id;
  });

  it("sends by email through the composer, stores only the token's hash, logs it on the timeline", async () => {
    const res = await sendQuote(
      rep,
      id,
      {
        channel: "EMAIL",
        contactId,
        subject: "Your quote",
        message: "Hello Ruth, here it is: {link}",
      },
      { email, now: NOW },
    );
    expect(res.status).toBe("SENT");
    token = tokenOf(res.link);
    expect(sent.at(-1)).toEqual({
      to: "ruth@kafue.example",
      text: `Hello Ruth, here it is: ${res.link}`,
    });
    const saved = await org.db.quote.findUniqueOrThrow({ where: { id } });
    expect(saved.status).toBe("SENT");
    expect(saved.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(saved)).not.toContain(token);
    const event = await org.db.engagementEvent.findFirstOrThrow({
      where: { opportunityId: dealId, type: "EMAIL_OUT" },
      orderBy: { occurredAt: "desc" },
    });
    expect(event.title).toContain("sent by email to Ruth Phiri");
    expect(event.contactId).toBe(contactId);
    const audit = await org.db.auditLog.findMany({
      where: { entity: "Quote", entityId: id, action: "UPDATE" },
    });
    expect(audit.length).toBeGreaterThanOrEqual(1);
  });

  it("a sent quote is never edited or deleted", async () => {
    expect(
      (await caught(updateQuote(rep, id, { lines, validUntil: "2026-12-20" }, { now: NOW }))).code,
    ).toBe("CONFLICT");
    expect((await caught(deleteQuote(rep, id))).code).toBe("CONFLICT");
  });

  it("refuses a send without a contact, and a contact on the do-not-contact list", async () => {
    const e = await caught(
      sendQuote(rep, id, { channel: "SMS", message: "Hi {link}" }, { sms, now: NOW }),
    );
    expect(e.fields?.contactId).toBeTruthy();
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: "+260971000111" } });
    const blocked = await caught(
      sendQuote(rep, id, { channel: "SMS", contactId, message: "Hi {link}" }, { sms, now: NOW }),
    );
    expect(blocked.message).toContain("do-not-contact");
    await org.db.doNotContact.deleteMany({});
  });

  it("the first open marks it viewed and tells the deal's owner once", async () => {
    const view = await openPublicQuote(token, { now: NOW });
    expect(view.state).toBe("open");
    if (view.state === "unavailable") throw new Error("unreachable");
    expect(view.sellerName).toBe(`${TAG} Luangwa Networks`);
    expect(view.lines).toHaveLength(2);
    await openPublicQuote(token, { now: NOW });
    const saved = await org.db.quote.findUniqueOrThrow({ where: { id } });
    expect(saved.status).toBe("VIEWED");
    expect(
      await org.db.notification.count({ where: { userId: rep.id, kind: "QUOTE_VIEWED" } }),
    ).toBe(1);
  });

  it("an unknown token is simply not available", async () => {
    expect((await openPublicQuote("x".repeat(32), { now: NOW })).state).toBe("unavailable");
    expect((await openPublicQuote("bad", { now: NOW })).state).toBe("unavailable");
  });

  it("accepting sets the deal's annual value and products and tells the owner", async () => {
    const res = await decideQuote({ token, decision: "ACCEPT", name: "Ruth Phiri" }, { now: NOW });
    expect(res.status).toBe("ACCEPTED");
    const quote = await org.db.quote.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    expect(quote.status).toBe("ACCEPTED");
    expect(quote.decidedByName).toBe("Ruth Phiri");
    const deal = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    // Fibre 4,310,000 over 24 months -> 2,155,000 a year; Colo 2,400,000 a year.
    expect(deal.amount).toBe(2_155_000 + 2_400_000);
    expect(deal.productCodes.sort()).toEqual(["COLO", "FIBRE"]);
    expect(
      await org.db.notification.count({ where: { userId: rep.id, kind: "QUOTE_ACCEPTED" } }),
    ).toBe(1);
    expect(
      await org.db.engagementEvent.count({
        where: { opportunityId: dealId, title: { contains: "accepted by Ruth Phiri" } },
      }),
    ).toBe(1);
  });

  it("cannot be answered twice", async () => {
    const e = await caught(
      decideQuote(
        { token, decision: "DECLINE", name: "Ruth", reason: "Changed my mind" },
        { now: NOW },
      ),
    );
    expect(e.code).toBe("CONFLICT");
    const view = await openPublicQuote(token, { now: NOW });
    expect(view.state).toBe("accepted");
  });

  it("offers the contract with the quote's lines carried over", async () => {
    const p = await prefillFor(legal, accountId, dealId, NOW);
    expect(p?.opportunity?.id).toBe(dealId);
    expect(p?.values.services).toContain("2 x Fibre 100 (24 months)");
    expect(p?.values.services).toContain("Colocation rack (12 months)");
    expect(p?.values.termMonths).toBe("24");
    expect(p?.values.annualValue).toBe(String((2_155_000 + 2_400_000) / 100));

    // The deal is not won yet, but the accepted quote is enough to save the contract.
    const template = await org.db.contractTemplate.create({
      data: {
        name: `${TAG} MSA`,
        body: "# MSA\n\n{{accountName}}: {{services}}, {{annualValue}} from {{startDate}} to {{endDate}}, {{termMonths}} months.\n\n{{customerSignatory}}",
      },
    });
    const contract = await createContract(legal, {
      templateId: template.id,
      accountId,
      opportunityId: dealId,
      values: { ...p!.values, customerSignatory: "Ruth Phiri", accountCity: "Lusaka" },
    });
    const saved = await org.db.contract.findUniqueOrThrow({ where: { id: contract.id } });
    expect(saved.opportunityId).toBe(dealId);
    expect(saved.annualValue).toBe(2_155_000 + 2_400_000);
  });
});

describe("declining, versions and expiry", () => {
  it("a decline needs a name and a reason, and records both", async () => {
    const q = await createQuote(
      rep,
      dealId,
      { lines: [lines[1]], validUntil: "2026-12-20" },
      { now: NOW },
    );
    const { link } = await sendQuote(rep, q.id, { channel: "LINK" }, { now: NOW });
    const token = tokenOf(link);
    const e = await caught(decideQuote({ token, decision: "DECLINE", name: "Ruth" }, { now: NOW }));
    expect(e.fields?.reason).toBeTruthy();
    await decideQuote(
      { token, decision: "DECLINE", name: "Ruth", reason: "Over budget" },
      { now: NOW },
    );
    const saved = await org.db.quote.findUniqueOrThrow({ where: { id: q.id } });
    expect(saved).toMatchObject({ status: "DECLINED", declineReason: "Over budget" });
    const note = await org.db.engagementEvent.findFirstOrThrow({
      where: { opportunityId: dealId, title: { contains: "declined by Ruth" } },
    });
    expect(note.body).toBe("Over budget");
  });

  it("a change makes a new version; sending it closes the older one", async () => {
    const v1 = await createQuote(
      rep,
      dealId,
      { lines: [lines[1]], validUntil: "2026-12-20" },
      { now: NOW },
    );
    const first = await sendQuote(rep, v1.id, { channel: "LINK" }, { now: NOW });
    const v2 = await reviseQuote(rep, v1.id, { now: NOW });
    expect(v2).toMatchObject({ number: v1.number, version: 2, status: "DRAFT" });
    expect((await caught(reviseQuote(rep, v1.id, { now: NOW }))).code).toBe("CONFLICT");
    // Still open until v2 goes out; v1 cannot be sent again once a newer version exists.
    expect((await org.db.quote.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe("SENT");
    expect((await caught(sendQuote(rep, v1.id, { channel: "LINK" }, { now: NOW }))).code).toBe(
      "CONFLICT",
    );
    await updateQuote(
      rep,
      v2.id,
      { lines: [{ ...lines[1], quantity: "2" }], validUntil: "2026-12-24" },
      { now: NOW },
    );
    await sendQuote(
      rep,
      v2.id,
      { channel: "SMS", contactId, message: "Updated: {link}" },
      { sms, now: NOW },
    );
    expect(texts.at(-1)?.body).toMatch(/^Updated: http.*\/quote\//);
    expect((await org.db.quote.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe("EXPIRED");
    expect((await openPublicQuote(tokenOf(first.link), { now: NOW })).state).toBe("unavailable");
    expect(
      await org.db.auditLog.count({
        where: { entity: "Quote", entityId: v2.id, action: "CREATE" },
      }),
    ).toBe(1);
  });

  it("a quote past its date shows as not available, becomes Expired and can't be accepted", async () => {
    const q = await createQuote(
      rep,
      dealId,
      { lines: [lines[1]], validUntil: "2026-12-05" },
      { now: NOW },
    );
    const { link } = await sendQuote(rep, q.id, { channel: "LINK" }, { now: NOW });
    const later = new Date("2026-12-06T08:00:00.000Z");
    const e = await caught(
      decideQuote({ token: tokenOf(link), decision: "ACCEPT", name: "Ruth" }, { now: later }),
    );
    expect(e.code).toBe("CONFLICT");
    expect((await openPublicQuote(tokenOf(link), { now: later })).state).toBe("unavailable");
    expect((await org.db.quote.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("EXPIRED");
    const panel = await getQuotePanel(rep, dealId, later);
    expect(panel.quotes.find((x) => x.id === q.id)?.status).toBe("EXPIRED");
    expect((await caught(sendQuote(rep, q.id, { channel: "LINK" }, { now: later }))).code).toBe(
      "CONFLICT",
    );
  });
});
