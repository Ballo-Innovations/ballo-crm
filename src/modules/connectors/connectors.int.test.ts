import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { sendRenewalEmails } from "@/modules/contracts/mutations";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { changeOpportunityStage, createLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  postChatAlert,
  pushToAccounting,
  removeConnector,
  saveAccountingConnector,
  saveChatConnector,
  testConnector,
  type ConnectorDeps,
} from "./mutations";
import { getConnectors } from "./queries";

// E18-06 against a real database and a stand-in for the mock-integrations service: chosen events
// post to chat with a link back, a signed contract or accepted quote goes to accounting once and
// keeps the reference, every call is in IntegrationLog, a failure never blocks, and no secret
// is stored in clear, logged or audited.
process.env.AUTH_SECRET ??= "test-secret-for-connectors-at-least-32-chars";
const TAG = `cn${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const HOOK = "https://hooks.chat.example/services/T1/B2/s3cr3t-hook-token";
const API_KEY = "acc_live_s3cr3t-key-000111";

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let accountId = "";
let templateId = "";
let calls: HttpRequest[] = [];
let down = false;
let n = 0;

/** What the mock-integrations service answers on the three new routes. */
const http: HttpClient = async (req) => {
  calls.push(req);
  if (down) return { status: 503, body: { detail: "The service is down." } };
  const path = new URL(req.url).pathname;
  n += 1;
  if (path === "/chat/messages") return { status: 201, body: { messageId: `CHAT-${n}` } };
  if (path === "/accounting/customers") return { status: 201, body: { customerRef: `CUS-${n}` } };
  if (path === "/accounting/invoices") return { status: 201, body: { invoiceRef: `INV-${n}` } };
  if (path === "/erp/orders") return { status: 201, body: { erpOrderId: `ERP-${n}` } };
  return { status: 404, body: { detail: "No such route." } };
};
const deps: ConnectorDeps = { config, http, appUrl: "https://crm.example" };
const chatCalls = () => calls.filter((c) => c.url.endsWith("/chat/messages"));
const bodyOf = (c: HttpRequest) => c.body as { channel: string; text: string; url: string };
const logs = (adapter: string) =>
  org.db.integrationLog.findMany({ where: { adapter }, orderBy: { at: "asc" } });

async function deal(stage = "NEGOTIATE") {
  return org.db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} Branch fibre ${++n}`,
      amount: 250_000_00,
      stage,
      closeDate: new Date("2031-06-30"),
      ownerId: rep.id,
    },
  });
}

async function contract(over: Partial<Prisma.ContractUncheckedCreateInput> = {}) {
  return org.db.contract.create({
    data: {
      accountId,
      templateId,
      title: `${TAG} Managed WAN ${++n}`,
      status: "SIGNED",
      annualValue: 120_000_00,
      startDate: new Date("2031-01-01"),
      endDate: new Date("2032-01-01"),
      mergeData: {},
      ...over,
    },
  });
}

async function quote(opportunityId: string, status = "ACCEPTED") {
  return org.db.quote.create({
    data: {
      opportunityId,
      number: ++n,
      status: status as "ACCEPTED",
      validUntil: new Date("2031-12-31"),
      total: 31_000_00,
      lines: {
        create: [
          {
            productCode: "F100",
            description: "Fibre 100 Mbps",
            quantity: 3,
            unitPrice: 9_000_00,
            listTotal: 27_000_00,
            total: 27_000_00,
          },
          {
            position: 1,
            productCode: "RTR",
            description: "Router",
            unitPrice: 4_000_00,
            listTotal: 4_000_00,
            total: 4_000_00,
          },
        ],
      },
    },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("adm", "ADMIN");
  rep = await org.user("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Retail`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  templateId = (
    await org.db.contractTemplate.create({ data: { name: `${TAG} MSA`, body: "Terms." } })
  ).id;
});

afterAll(async () => {
  await org?.remove();
});

beforeEach(async () => {
  calls = [];
  down = false;
  await org.db.integrationLog.deleteMany({});
  await org.db.connector.deleteMany({});
});

const chatOn = (events: string[], extra: Record<string, unknown> = {}) =>
  saveChatConnector(
    admin,
    { channel: "#sales", webhookUrl: HOOK, events, active: true, ...extra },
    deps,
  );
const accountingOn = () => saveAccountingConnector(admin, { apiKey: API_KEY, active: true }, deps);

describe("setting up", () => {
  it("only an admin saves, tests or disconnects a connector", async () => {
    const input = { channel: "#sales", events: ["deal.won"], active: true };
    expect((await caught(saveChatConnector(rep, input, deps))).code).toBe("FORBIDDEN");
    expect((await caught(saveAccountingConnector(rep, { active: true }, deps))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(testConnector(rep, { kind: "CHAT" }, deps))).code).toBe("FORBIDDEN");
    expect((await caught(removeConnector(rep, { kind: "CHAT" }))).code).toBe("FORBIDDEN");
    expect(await getConnectors(rep)).toEqual({ allowed: false });
  });

  it("refuses an empty channel, no events, an unknown event and an unsafe address", async () => {
    const ok = { channel: "#sales", events: ["deal.won"], active: true };
    const bad = [
      { ...ok, channel: " " },
      { ...ok, events: [] },
      { ...ok, events: ["deal.deleted"] },
      { ...ok, webhookUrl: "http://hooks.chat.example/x" },
      { ...ok, webhookUrl: "https://127.0.0.1/x" },
    ];
    for (const input of bad) {
      expect((await caught(saveChatConnector(admin, input, deps))).code).toBe("VALIDATION");
    }
    expect(await org.db.connector.count({})).toBe(0);
  });

  it("keeps the secret sealed: not in the row, the view or the audit log", async () => {
    await chatOn(["deal.won", "lead.gold"]);
    await accountingOn();
    const rows = await org.db.connector.findMany({});
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.secretEnc).toMatch(/^v1:/);
      expect(JSON.stringify(r)).not.toContain("s3cr3t");
    }
    const view = await getConnectors(admin);
    expect(view).toMatchObject({
      allowed: true,
      chat: {
        active: true,
        channel: "#sales",
        events: ["deal.won", "lead.gold"],
        secretLast4: "oken",
      },
      accounting: { active: true, secretLast4: "0111" },
      accountingPushed: 0,
    });
    expect(JSON.stringify(view)).not.toContain("s3cr3t");
    const audit = await org.db.auditLog.findMany({ where: { entity: "Connector" } });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain("s3cr3t");
    expect(JSON.stringify(audit)).not.toContain("secretEnc");
  });

  it("a later save without an address keeps the saved one; disconnect deletes the row", async () => {
    await chatOn(["deal.won"]);
    const first = await org.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } });
    await saveChatConnector(
      admin,
      { channel: "#wins", webhookUrl: "", events: ["renewal.due"], active: false },
      deps,
    );
    const second = await org.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } });
    expect(second).toMatchObject({
      id: first.id,
      channel: "#wins",
      events: ["renewal.due"],
      active: false,
      secretEnc: first.secretEnc,
    });
    expect(await removeConnector(admin, { kind: "CHAT" })).toEqual({ removed: true });
    expect(await org.db.connector.count({})).toBe(0);
    expect((await caught(removeConnector(admin, { kind: "CHAT" }))).code).toBe("NOT_FOUND");
  });

  it("the test buttons call the service, write a log row and record the outcome", async () => {
    expect((await caught(testConnector(admin, { kind: "CHAT" }, deps))).code).toBe("CONFLICT");
    await chatOn(["deal.won"]);
    await accountingOn();
    const chat = await testConnector(admin, { kind: "CHAT" }, deps);
    expect(chat.ok).toBe(true);
    expect(bodyOf(chatCalls()[0]!)).toMatchObject({
      channel: "#sales",
      url: "https://crm.example/settings?tab=integrations",
    });
    expect((await testConnector(admin, { kind: "ACCOUNTING" }, deps)).ok).toBe(true);
    expect(await logs("CHAT")).toHaveLength(1);
    expect(await logs("ACCOUNTING")).toHaveLength(1);
    const row = await org.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } });
    expect(row.lastTestedAt).not.toBeNull();
    expect(row.lastError).toBeNull();

    down = true;
    const failed = await testConnector(admin, { kind: "CHAT" }, deps);
    expect(failed).toMatchObject({ ok: false, error: "The service is down." });
    expect((await org.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } })).lastError).toBe(
      "The service is down.",
    );
    expect((await logs("CHAT")).map((l) => l.status)).toEqual(["OK", "FAILED"]);
    expect(JSON.stringify(await org.db.integrationLog.findMany({}))).not.toContain("s3cr3t");
  });
});

describe("chat alerts", () => {
  it("nothing posts without a connector, when paused, or for an event that was not chosen", async () => {
    const d = await deal();
    expect(await postChatAlert(org.id, { type: "deal.won", dealId: d.id }, deps)).toEqual({
      posted: false,
      reason: "OFF",
    });
    await chatOn(["lead.gold"]);
    expect(await postChatAlert(org.id, { type: "deal.won", dealId: d.id }, deps)).toEqual({
      posted: false,
      reason: "NOT_CHOSEN",
    });
    await chatOn(["deal.won"], { active: false });
    expect(await postChatAlert(org.id, { type: "deal.won", dealId: d.id }, deps)).toEqual({
      posted: false,
      reason: "OFF",
    });
    expect(calls).toHaveLength(0);
    expect(await logs("CHAT")).toHaveLength(0);
  });

  it("winning a deal posts it with a link back, and the win stands when chat is down", async () => {
    await chatOn(["deal.won"]);
    const d = await deal();
    await changeOpportunityStage(rep, d.id, { stage: "CLOSED_WON" }, { integrations: deps });
    expect(chatCalls()).toHaveLength(1);
    const sent = bodyOf(chatCalls()[0]!);
    expect(sent.channel).toBe("#sales");
    expect(sent.text).toContain(`Deal won: ${d.name} at ${TAG} Kafue Retail`);
    expect(sent.text).toContain("250,000");
    expect(sent.url).toBe(`https://crm.example/pipeline?open=${d.id}`);
    expect(JSON.stringify(calls)).not.toContain("s3cr3t");
    expect((await logs("CHAT")).map((l) => l.status)).toEqual(["OK"]);

    down = true;
    const second = await deal();
    const saved = await changeOpportunityStage(
      rep,
      second.id,
      { stage: "CLOSED_WON" },
      { integrations: deps },
    );
    expect(saved.stage).toBe("CLOSED_WON");
    expect((await logs("CHAT")).map((l) => l.status)).toEqual(["OK", "FAILED"]);
    expect((await org.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } })).lastError).toBe(
      "The service is down.",
    );
  });

  it("a GOLD lead, an approval request and a renewal each say what happened", async () => {
    await chatOn(["lead.gold", "approval.requested", "renewal.due"]);
    const lead = await createLead(rep, { company: `${TAG} Chisamba Mills`, contactName: "Mwila" });
    await org.db.lead.update({ where: { id: lead.id }, data: { grade: "GOLD" } });
    expect((await postChatAlert(org.id, { type: "lead.gold", leadId: lead.id }, deps)).posted).toBe(
      true,
    );
    const d = await deal();
    await postChatAlert(
      org.id,
      {
        type: "approval.requested",
        dealId: d.id,
        quoteNumber: 7,
        quoteVersion: 2,
        discountBps: 1800,
        requesterName: "Mutale",
        reason: "Matching a rival offer",
      },
      deps,
    );
    const c = await contract({ endDate: new Date("2031-07-01") });
    await postChatAlert(org.id, { type: "renewal.due", contractId: c.id, daysLeft: 30 }, deps);

    const [gold, approval, renewal] = chatCalls().map(bodyOf);
    expect(gold).toMatchObject({
      text: `Gold lead arrived: ${TAG} Chisamba Mills (Mwila).`,
      url: `https://crm.example/leads?open=${lead.id}`,
    });
    expect(approval!.text).toContain("Mutale asks for 18% off quote Q-0007 v2");
    expect(approval!.text).toContain("Matching a rival offer");
    expect(approval!.url).toBe(`https://crm.example/pipeline?open=${d.id}`);
    expect(renewal!.text).toContain(`Renewal due: ${c.title} for ${TAG} Kafue Retail ends on`);
    expect(renewal!.text).toContain("30 days from now");
    expect(renewal!.url).toBe(`https://crm.example/contracts?open=${c.id}`);
  });

  it("a record that is gone posts nothing and does not throw", async () => {
    await chatOn(["deal.won"]);
    expect(await postChatAlert(org.id, { type: "deal.won", dealId: "missing" }, deps)).toEqual({
      posted: false,
      reason: "FAILED",
    });
    expect(calls).toHaveLength(0);
  });

  it("the nightly renewal run posts once when a contract comes within 30 days", async () => {
    await chatOn(["renewal.due"]);
    await org.db.contract.deleteMany({});
    const now = new Date("2031-06-01T08:00:00Z");
    const far = await contract({ endDate: new Date("2031-08-20T00:00:00Z") });
    const near = await contract({ endDate: new Date("2031-06-25T00:00:00Z") });
    // The nightly job uses the real registry, not the stand-in: with no owner there is no
    // email to send, and the chat post is tried once and logged, whatever its outcome.
    await org.db.account.update({ where: { id: accountId }, data: { ownerId: null } });
    try {
      await sendRenewalEmails(org.id, now);
      expect(
        (await org.db.contract.findUniqueOrThrow({ where: { id: near.id } })).renewalNotifiedMark,
      ).toBe(30);
      expect(
        (await org.db.contract.findUniqueOrThrow({ where: { id: far.id } })).renewalNotifiedMark,
      ).toBe(90);
      expect(await logs("CHAT")).toHaveLength(1);
      await sendRenewalEmails(org.id, now);
      expect(await logs("CHAT")).toHaveLength(1);
    } finally {
      await org.db.account.update({ where: { id: accountId }, data: { ownerId: rep.id } });
      await org.db.contract.deleteMany({ where: { id: { in: [far.id, near.id] } } });
    }
  });
});

describe("accounting", () => {
  it("does nothing while the connector is off or the record is not signed or accepted", async () => {
    const c = await contract();
    expect(await pushToAccounting(org.id, { kind: "contract", id: c.id }, deps)).toEqual({
      pushed: false,
      reason: "OFF",
    });
    await accountingOn();
    const draft = await contract({ status: "DRAFT" });
    expect(await pushToAccounting(org.id, { kind: "contract", id: draft.id }, deps)).toEqual({
      pushed: false,
      reason: "NOT_READY",
    });
    const d = await deal();
    const sent = await quote(d.id, "SENT");
    expect(await pushToAccounting(org.id, { kind: "quote", id: sent.id }, deps)).toEqual({
      pushed: false,
      reason: "NOT_READY",
    });
    expect(await pushToAccounting(org.id, { kind: "quote", id: "missing" }, deps)).toEqual({
      pushed: false,
      reason: "NOT_READY",
    });
    expect(calls).toHaveLength(0);
  });

  it("a signed contract pushes the customer and an invoice draft, stores the reference, once", async () => {
    await accountingOn();
    await org.db.account.update({ where: { id: accountId }, data: { accountingRef: null } });
    const c = await contract();
    const out = await pushToAccounting(org.id, { kind: "contract", id: c.id }, deps);
    expect(out).toMatchObject({ pushed: true });
    if (!out.pushed) throw new Error("not pushed");
    expect(calls.map((x) => new URL(x.url).pathname)).toEqual([
      "/accounting/customers",
      "/accounting/invoices",
    ]);
    expect(calls[0]!.body).toMatchObject({ externalRef: accountId, name: `${TAG} Kafue Retail` });
    expect(calls[1]!.body).toMatchObject({
      externalRef: `contract:${c.id}`,
      customerRef: out.customerRef,
      title: c.title,
      total: 120_000_00,
      lines: [{ description: c.title, quantity: 1, unitPrice: 120_000_00 }],
    });
    expect(JSON.stringify(calls)).not.toContain("s3cr3t");
    const stored = await org.db.contract.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored.accountingRef).toBe(out.invoiceRef);
    expect(stored.accountingPushedAt).not.toBeNull();
    expect(
      (await org.db.account.findUniqueOrThrow({ where: { id: accountId } })).accountingRef,
    ).toBe(out.customerRef);
    const rows = await logs("ACCOUNTING");
    expect(rows.map((l) => l.status)).toEqual(["OK", "OK"]);
    expect(JSON.stringify(rows)).not.toContain("s3cr3t");

    // Never twice for one contract, also when two runs race.
    const again = await Promise.all([
      pushToAccounting(org.id, { kind: "contract", id: c.id }, deps),
      pushToAccounting(org.id, { kind: "contract", id: c.id }, deps),
    ]);
    expect(again).toEqual([
      { pushed: false, reason: "ALREADY_PUSHED" },
      { pushed: false, reason: "ALREADY_PUSHED" },
    ]);
    expect(calls).toHaveLength(2);
    expect((await getConnectors(admin)) as { accountingPushed: number }).toMatchObject({
      accountingPushed: 1,
    });
  });

  it("an accepted quote goes with its lines, and the customer is not pushed a second time", async () => {
    await accountingOn();
    await org.db.account.update({ where: { id: accountId }, data: { accountingRef: "CUS-known" } });
    const d = await deal();
    const q = await quote(d.id);
    const out = await pushToAccounting(org.id, { kind: "quote", id: q.id }, deps);
    expect(out).toMatchObject({ pushed: true, customerRef: "CUS-known" });
    expect(calls.map((x) => new URL(x.url).pathname)).toEqual(["/accounting/invoices"]);
    expect(calls[0]!.body).toMatchObject({
      externalRef: `quote:${q.id}`,
      customerRef: "CUS-known",
      total: 31_000_00,
      lines: [
        { description: "Fibre 100 Mbps x 3", quantity: 1, unitPrice: 27_000_00 },
        { description: "Router", quantity: 1, unitPrice: 4_000_00 },
      ],
    });
    expect((await org.db.quote.findUniqueOrThrow({ where: { id: q.id } })).accountingRef).toBe(
      out.pushed ? out.invoiceRef : "",
    );

    // The same deal's contract, signed later, takes the quote's invoice: no second draft.
    const c = await contract({ opportunityId: d.id });
    calls = [];
    expect(await pushToAccounting(org.id, { kind: "contract", id: c.id }, deps)).toEqual({
      pushed: false,
      reason: "SAME_DEAL",
      invoiceRef: out.pushed ? out.invoiceRef : "",
    });
    expect(calls).toHaveLength(0);
    expect((await org.db.contract.findUniqueOrThrow({ where: { id: c.id } })).accountingRef).toBe(
      out.pushed ? out.invoiceRef : "",
    );
  });

  it("a failure is logged, noted on the connector and leaves the record free to try again", async () => {
    await accountingOn();
    await org.db.account.update({ where: { id: accountId }, data: { accountingRef: "CUS-known" } });
    const c = await contract();
    down = true;
    expect(await pushToAccounting(org.id, { kind: "contract", id: c.id }, deps)).toEqual({
      pushed: false,
      reason: "FAILED",
    });
    expect(await org.db.contract.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      accountingRef: null,
      accountingPushedAt: null,
    });
    expect((await logs("ACCOUNTING")).map((l) => l.status)).toEqual(["FAILED"]);
    expect(
      (await org.db.connector.findFirstOrThrow({ where: { kind: "ACCOUNTING" } })).lastError,
    ).toBe("The service is down.");

    down = false;
    expect(await pushToAccounting(org.id, { kind: "contract", id: c.id }, deps)).toMatchObject({
      pushed: true,
    });
    expect(
      (await org.db.connector.findFirstOrThrow({ where: { kind: "ACCOUNTING" } })).lastError,
    ).toBeNull();
  });
});
