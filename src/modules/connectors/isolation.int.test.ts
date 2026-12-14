import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { RegistryConfig } from "@/modules/integrations/registry";
import { openValue } from "@/modules/integrations/webhook-secrets/service";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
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
import { secretContext } from "./service";

// E18-06, ADR-005: another organisation cannot see, change, test or use this one's connectors,
// its events never reach this one's channel, and its records are never pushed through this
// one's accounting connector.
const KEY = "test-key-for-connector-isolation-32-chars";
const TAG = `cni${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};
const calls: HttpRequest[] = [];
const http: HttpClient = async (req) => {
  calls.push(req);
  return { status: 201, body: { messageId: "CHAT-1", customerRef: "CUS-1", invoiceRef: "INV-1" } };
};
const deps: ConnectorDeps = { config, http, key: KEY, appUrl: "https://crm.example" };

let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let dealB = "";
let contractB = "";

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  await saveChatConnector(
    adminA,
    {
      channel: "#a-sales",
      webhookUrl: "https://hooks.chat.example/a/s3cr3t-a-hook",
      events: ["deal.won"],
      active: true,
    },
    deps,
  );
  await saveAccountingConnector(adminA, { apiKey: "acc_s3cr3t-a-key-0001", active: true }, deps);
  const account = await b.db.account.create({
    data: { name: `${TAG} B Co`, sector: "RETAIL", ownerId: adminB.id },
  });
  dealB = (
    await b.db.opportunity.create({
      data: {
        accountId: account.id,
        name: `${TAG} B deal`,
        amount: 1_000_00,
        stage: "CLOSED_WON",
        closeDate: new Date("2031-06-30"),
        ownerId: adminB.id,
      },
    })
  ).id;
  const template = await b.db.contractTemplate.create({ data: { name: "MSA", body: "Terms." } });
  contractB = (
    await b.db.contract.create({
      data: {
        accountId: account.id,
        templateId: template.id,
        title: `${TAG} B contract`,
        status: "SIGNED",
        annualValue: 1_000_00,
        startDate: new Date("2031-01-01"),
        endDate: new Date("2032-01-01"),
        mergeData: {},
      },
    })
  ).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("connectors across organisations", () => {
  it("B sees none of A's connectors and cannot test or disconnect them", async () => {
    expect(await getConnectors(adminB)).toMatchObject({
      allowed: true,
      chat: null,
      accounting: null,
      accountingPushed: 0,
    });
    expect((await caught(testConnector(adminB, { kind: "CHAT" }, deps))).code).toBe("CONFLICT");
    expect((await caught(removeConnector(adminB, { kind: "ACCOUNTING" }))).code).toBe("NOT_FOUND");
    expect(await a.db.connector.count({})).toBe(2);
    expect(calls).toHaveLength(0);
  });

  it("B's events and records never go through A's connectors, and A cannot push B's records", async () => {
    expect(await postChatAlert(b.id, { type: "deal.won", dealId: dealB }, deps)).toEqual({
      posted: false,
      reason: "OFF",
    });
    expect(await pushToAccounting(b.id, { kind: "contract", id: contractB }, deps)).toEqual({
      pushed: false,
      reason: "OFF",
    });
    // A's connectors are on, but B's deal and contract do not exist for A.
    expect(await postChatAlert(a.id, { type: "deal.won", dealId: dealB }, deps)).toEqual({
      posted: false,
      reason: "FAILED",
    });
    expect(await pushToAccounting(a.id, { kind: "contract", id: contractB }, deps)).toEqual({
      pushed: false,
      reason: "NOT_READY",
    });
    expect(calls).toHaveLength(0);
    expect(await b.db.contract.findUniqueOrThrow({ where: { id: contractB } })).toMatchObject({
      accountingRef: null,
      accountingPushedAt: null,
    });
    expect(await b.db.integrationLog.count({})).toBe(0);
  });

  it("B's own connector is its own row, and a secret copied from A does not open on it", async () => {
    await saveChatConnector(
      adminB,
      { channel: "#b-sales", webhookUrl: "", events: ["deal.won"], active: true },
      deps,
    );
    const rowA = await a.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } });
    const rowB = await b.db.connector.findFirstOrThrow({ where: { kind: "CHAT" } });
    expect(rowB.id).not.toBe(rowA.id);
    expect(rowB.secretEnc).toBeNull();
    expect(openValue(rowA.secretEnc!, KEY, secretContext(a.id, "CHAT"))).toContain("s3cr3t-a-hook");
    expect(openValue(rowA.secretEnc!, KEY, secretContext(b.id, "CHAT"))).toBeNull();

    expect((await postChatAlert(b.id, { type: "deal.won", dealId: dealB }, deps)).posted).toBe(
      true,
    );
    expect(calls).toHaveLength(1);
    expect((calls[0]!.body as { channel: string }).channel).toBe("#b-sales");
    expect(await a.db.integrationLog.count({})).toBe(0);
    expect(await b.db.integrationLog.count({ where: { adapter: "CHAT" } })).toBe(1);
    expect((await getConnectors(adminA)) as { chat: { channel: string } }).toMatchObject({
      chat: { channel: "#a-sales" },
    });
  });
});
