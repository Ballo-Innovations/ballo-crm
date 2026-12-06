import { db } from "@/lib/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { formatZMWCompact } from "@/lib/money";
import type { Transport } from "@/lib/narrative-client";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { confirmWrite, runAgentTurn, type AgentDeps } from "./loop";
import { MAX_ROUNDS } from "./service";
import { TOOLS, catalogFor } from "./tools";

// E5-09 / ADR-006, against a real database. Brutus is a fake transport: no test calls a model.
// Tools run as the user through the screens' own filters and mutations, so a rep cannot read or
// change another team's records through Brutus, another organisation is never visible, writes
// are audited as the user, and a write never runs without the user's confirmation.

const TAG = `ag${Date.now().toString(36)}`;
const DAY = 86_400_000;
const SECRET = "agent-test-secret-0123456789abcdef";

let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let rival: SessionUser;
let manager: SessionUser;
let viewer: SessionUser;
let admin: SessionUser;
let stranger: SessionUser;
let accountId = "";
let dealId = "";
let rivalDealId = "";

type Sent = {
  taskType: string;
  payload: {
    steps: { tool: string; ok: boolean; error?: string; result?: unknown }[];
    tools: { name: string; kind: string }[];
    feedback?: string;
    forceReply: boolean;
    context: Record<string, unknown>;
  };
};

/** A Brutus that answers from a script, one decision per call, and records what it was sent. */
function fakeBrutus(script: Array<unknown | ((sent: Sent) => unknown)>) {
  const sent: Sent[] = [];
  let i = 0;
  const transport: Transport = async ({ body }) => {
    const call = body as Sent;
    sent.push(structuredClone(call));
    const next = script[Math.min(i++, script.length - 1)];
    const data = typeof next === "function" ? (next as (s: Sent) => unknown)(call) : next;
    if (data instanceof Error) throw data;
    return { status: 200, body: { success: true, data } };
  };
  return { transport, sent };
}

function deps(transport: Transport, over: Partial<AgentDeps> = {}): AgentDeps {
  return {
    env: { url: "http://brutus.test", apiKey: "k" },
    transport,
    secret: SECRET,
    now: Date.now,
    nonce: () => `${Math.random()}`,
    rules: async () => ({ text: "RULES ANSWER", links: [], followUps: ["x"] }),
    warn: () => {},
    ...over,
  };
}

const ask = (
  user: SessionUser,
  message: string,
  d: AgentDeps,
  path = "/pipeline",
  openId: string | null = null,
) => runAgentTurn(user, { message, path, openId, history: [] }, d);

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  rep = await org.user("rep", "REP", "team-a");
  rival = await org.user("rival", "REP", "team-b");
  manager = await org.user("manager", "MANAGER", null);
  viewer = await org.user("viewer", "READONLY", null);
  admin = await org.user("admin", "ADMIN", null);
  stranger = await other.user("stranger", "ADMIN", null);

  const account = await org.db.account.create({
    data: { name: `${TAG} Kitwe Smelting Works`, sector: "MINING", city: "Kitwe", ownerId: rep.id },
  });
  accountId = account.id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        accountId,
        name: "CLOUD expansion",
        amount: 420_000_00,
        weightedValue: 150_000_00,
        stage: "PROPOSE",
        ownerId: rep.id,
        closeDate: new Date(Date.now() + 20 * DAY),
        lastActivityAt: new Date(Date.now() - 2 * DAY),
      },
    })
  ).id;
  const rivalAccount = await org.db.account.create({
    data: { name: `${TAG} Secret Mines`, sector: "MINING", ownerId: rival.id },
  });
  rivalDealId = (
    await org.db.opportunity.create({
      data: {
        accountId: rivalAccount.id,
        name: "Hidden fibre",
        amount: 90_000_00,
        weightedValue: 20_000_00,
        stage: "QUALIFY",
        ownerId: rival.id,
        closeDate: new Date(Date.now() + 30 * DAY),
        lastActivityAt: new Date(),
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("the tool catalog", () => {
  it("has unique snake_case names, and every write describes itself and says what to refresh", () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of TOOLS) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]+$/);
      expect(t.description.length).toBeGreaterThan(10);
      expect(/[–—]/.test(t.description)).toBe(false);
      if (t.kind === "write") {
        expect(t.describe, t.name).toBeTypeOf("function");
        expect(t.revalidate?.length, t.name).toBeGreaterThan(0);
      }
    }
    expect(names.length).toBeLessThanOrEqual(80);
  });

  it("offers only what the role can do", () => {
    const of = (u: SessionUser) => catalogFor(u).map((t) => t.name);
    const viewerTools = catalogFor(viewer);
    // A read-only user may not change records; only their own notifications and shared insights.
    expect(
      viewerTools
        .filter((t) => t.kind === "write")
        .map((t) => t.name)
        .sort(),
    ).toEqual(["dismiss_insight", "mark_notifications_read"].sort());
    expect(of(rep)).toContain("move_deal");
    expect(of(rep)).not.toContain("reassign_owner");
    expect(of(rep)).not.toContain("invite_member");
    expect(of(rep)).not.toContain("create_contract");
    expect(of(manager)).toContain("reassign_owner");
    expect(of(manager)).not.toContain("change_user");
    expect(of(admin)).toEqual(
      expect.arrayContaining(["change_user", "invite_member", "save_product", "list_users"]),
    );
  });
});

describe("reads", () => {
  it("answer from the user's records, checked against the tool results", async () => {
    const { transport, sent } = fakeBrutus([
      {
        type: "tool_calls",
        calls: [{ tool: "get_deal", args: { dealId } }],
        progress: "Opening the deal",
      },
      (s: Sent) => {
        const r = s.payload.steps[0]!.result as { amount: string; stage: string };
        return {
          type: "reply",
          reply: `CLOUD expansion is in ${r.stage} at ${r.amount}.`,
          suggestions: ["Move it to Negotiate"],
        };
      },
    ]);
    const out = await ask(rep, "How is the CLOUD deal?", deps(transport));
    expect(out.source).toBe("brutus");
    expect(out.text).toBe(`CLOUD expansion is in PROPOSE at ${formatZMWCompact(420_000_00)}.`);
    expect(out.activity).toEqual(["Opening the deal"]);
    expect(out.followUps).toEqual(["Move it to Negotiate"]);
    expect(out.links[0]!.href).toBe(`/pipeline?open=${dealId}`);
    expect(sent[0]!.taskType).toBe("crm-agent-turn");
  });

  it("never show a rep another team's deal", async () => {
    const { transport, sent } = fakeBrutus([
      {
        type: "tool_calls",
        calls: [
          { tool: "get_deal", args: { dealId: rivalDealId } },
          { tool: "search_records", args: { query: `${TAG} Secret` } },
        ],
      },
      { type: "reply", reply: "I can't see that deal.", suggestions: [] },
    ]);
    await ask(rep, "Show me Hidden fibre", deps(transport));
    const [deal, search] = sent[1]!.payload.steps;
    expect(deal).toMatchObject({
      tool: "get_deal",
      ok: false,
      error: "That deal isn't available.",
    });
    expect(JSON.stringify(search!.result)).not.toContain("Secret Mines");
  });

  it("never show another organisation's records", async () => {
    const { transport, sent } = fakeBrutus([
      {
        type: "tool_calls",
        calls: [
          { tool: "search_records", args: { query: TAG } },
          { tool: "account_overview", args: { accountId } },
          { tool: "get_deal", args: { dealId } },
        ],
      },
      { type: "reply", reply: "Nothing there.", suggestions: [] },
    ]);
    await ask(stranger, "Find Kitwe", deps(transport));
    const steps = sent[1]!.payload.steps;
    expect(JSON.stringify(steps[0]!.result)).not.toContain("Kitwe");
    expect(steps[1]).toMatchObject({ ok: false });
    expect(steps[2]).toMatchObject({ ok: false });
  });

  it("tell Brutus what is open on the page, only when the user can see it", async () => {
    const seen = fakeBrutus([{ type: "reply", reply: "Hello.", suggestions: [] }]);
    await ask(rep, "hi", deps(seen.transport), "/pipeline", dealId);
    expect(seen.sent[0]!.payload.context.openRecord).toMatchObject({
      type: "deal",
      dealId,
      name: `${TAG} Kitwe Smelting Works - CLOUD expansion`,
    });
    const hidden = fakeBrutus([{ type: "reply", reply: "Hello.", suggestions: [] }]);
    await ask(rep, "hi", deps(hidden.transport), "/pipeline", rivalDealId);
    expect(hidden.sent[0]!.payload.context.openRecord).toBeNull();
  });

  it("tell Brutus what kind of organisation it is and what it calls things (E20-09)", async () => {
    const b2b = fakeBrutus([{ type: "reply", reply: "Hello.", suggestions: [] }]);
    await ask(rep, "hi", deps(b2b.transport));
    expect(b2b.sent[0]!.payload.context.organisation).toContain('accounts are called "Accounts"');

    await db.organisation.update({ where: { id: org.id }, data: { industryPack: "church" } });
    try {
      const church = fakeBrutus([{ type: "reply", reply: "Hello.", suggestions: [] }]);
      await ask(rep, "hi", deps(church.transport));
      const line = String(church.sent[0]!.payload.context.organisation);
      expect(line).toContain("church or faith community");
      expect(line).toContain('leads are called "Visitors"');
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { industryPack: "b2b" } });
    }
  });
});

describe("writes", () => {
  it("are proposed, not run; Confirm runs them as the user, audited, once", async () => {
    const { transport } = fakeBrutus([
      { type: "propose", call: { tool: "move_deal", args: { dealId, stage: "NEGOTIATE" } } },
    ]);
    const out = await ask(rep, "Move this deal to Negotiate", deps(transport), "/pipeline", dealId);
    expect(out.proposal).toMatchObject({
      tool: "move_deal",
      summary: `Move ${TAG} Kitwe Smelting Works - CLOUD expansion to Negotiate?`,
    });
    // Nothing changed yet.
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } })).stage).toBe(
      "PROPOSE",
    );

    // Someone else cannot use the card.
    expect(
      await confirmWrite(rival, out.proposal!.token, { secret: SECRET, now: Date.now }),
    ).toMatchObject({ ok: false });
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } })).stage).toBe(
      "PROPOSE",
    );

    const done = await confirmWrite(rep, out.proposal!.token, { secret: SECRET, now: Date.now });
    expect(done).toMatchObject({
      ok: true,
      result: { text: "CLOUD expansion is now in Negotiate." },
    });
    expect(done.ok && done.revalidate).toContain("/pipeline");
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } })).stage).toBe(
      "NEGOTIATE",
    );
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Opportunity", entityId: dealId, action: "UPDATE" },
      orderBy: { at: "desc" },
    });
    expect(audit?.actorId).toBe(rep.id);

    expect(await confirmWrite(rep, out.proposal!.token, { secret: SECRET, now: Date.now })).toEqual(
      { ok: false, message: "That change was already made." },
    );
  });

  it("refuse a rep's change to another team's deal before any card is shown", async () => {
    const { transport, sent } = fakeBrutus([
      {
        type: "propose",
        call: { tool: "move_deal", args: { dealId: rivalDealId, stage: "CLOSED_WON" } },
      },
      { type: "reply", reply: "You can't change that deal.", suggestions: [] },
    ]);
    const out = await ask(rep, "Mark Hidden fibre as won", deps(transport));
    expect(out.proposal).toBeNull();
    expect(sent[1]!.payload.steps[0]).toMatchObject({ tool: "move_deal", ok: false });
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: rivalDealId } })).stage).toBe(
      "QUALIFY",
    );
  });

  it("refuse a write the role cannot make, even with a signed card", async () => {
    const { transport } = fakeBrutus([
      {
        type: "propose",
        call: { tool: "log_activity", args: { dealId, type: "CALL", title: "Spoke to the CFO" } },
      },
    ]);
    const out = await ask(rep, "Log a call", deps(transport));
    expect(out.proposal?.summary).toBe(
      `Log a call on ${TAG} Kitwe Smelting Works - CLOUD expansion: "Spoke to the CFO"?`,
    );
    // The same user, later demoted to read-only, cannot run it.
    const demoted = { ...rep, role: "READONLY" as const };
    expect(
      await confirmWrite(demoted, out.proposal!.token, { secret: SECRET, now: Date.now }),
    ).toEqual({ ok: false, message: "You can't make that change." });
    expect(
      await org.db.engagementEvent.count({
        where: { opportunityId: dealId, title: "Spoke to the CFO" },
      }),
    ).toBe(0);
    const ok = await confirmWrite(rep, out.proposal!.token, { secret: SECRET, now: Date.now });
    expect(ok.ok).toBe(true);
    expect(
      await org.db.engagementEvent.count({
        where: { opportunityId: dealId, title: "Spoke to the CFO" },
      }),
    ).toBe(1);
  });

  it("refuse an expired card", async () => {
    const { transport } = fakeBrutus([
      { type: "propose", call: { tool: "move_deal", args: { dealId, stage: "DISCOVER" } } },
    ]);
    const out = await ask(rep, "Back to Discover", deps(transport));
    const late = await confirmWrite(rep, out.proposal!.token, {
      secret: SECRET,
      now: () => Date.now() + 11 * 60_000,
    });
    expect(late).toEqual({ ok: false, message: "That change waited too long. Ask me again." });
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } })).stage).toBe(
      "NEGOTIATE",
    );
  });
});

describe("trust and fallbacks", () => {
  it("ask Brutus once more when a reply has a figure the tools did not give, then use the template", async () => {
    const { transport, sent } = fakeBrutus([
      { type: "tool_calls", calls: [{ tool: "get_deal", args: { dealId } }] },
      { type: "reply", reply: "It is worth K 9M.", suggestions: [] },
      { type: "reply", reply: "It is worth K 7M.", suggestions: [] },
    ]);
    const out = await ask(rep, "What is it worth?", deps(transport));
    expect(sent[2]!.payload.feedback).toContain("number not in the facts");
    expect(out.source).toBe("template");
    expect(out.text).toContain("CLOUD expansion at");
    expect(out.text).toContain(formatZMWCompact(420_000_00));
  });

  it("answer from the rules without a key, and when Brutus fails or times out", async () => {
    const never = fakeBrutus([{ type: "reply", reply: "x", suggestions: [] }]);
    expect(
      await ask(rep, "hi", deps(never.transport, { env: { url: "http://x", apiKey: undefined } })),
    ).toMatchObject({ source: "rules", text: "RULES ANSWER" });
    expect(never.sent).toHaveLength(0);

    const down = fakeBrutus([new Error("ECONNREFUSED")]);
    expect(await ask(rep, "hi", deps(down.transport))).toMatchObject({ source: "rules" });

    const slow: Transport = () => new Promise(() => {});
    expect(await ask(rep, "hi", deps(slow, { callTimeoutMs: 50 }))).toMatchObject({
      source: "rules",
    });

    const garbage: Transport = async () => ({ status: 500, body: null });
    expect(await ask(rep, "hi", deps(garbage))).toMatchObject({ source: "rules" });
  });

  it("caps the tool rounds and forces a reply on the last one", async () => {
    const { transport, sent } = fakeBrutus([
      (s: Sent) =>
        s.payload.forceReply
          ? { type: "reply", reply: "Done.", suggestions: [] }
          : { type: "tool_calls", calls: [{ tool: "focus_list", args: {} }] },
    ]);
    const out = await ask(rep, "Loop forever", deps(transport));
    expect(out.text).toBe("Done.");
    expect(sent.length).toBeLessThanOrEqual(MAX_ROUNDS);
    expect(sent.at(-1)!.payload.forceReply).toBe(true);
  });
});

describe("each write tool reaches its mutation", () => {
  /** Proposes `tool` as `user` through the loop, then confirms it. */
  async function run(user: SessionUser, tool: string, args: Record<string, unknown>) {
    const { transport, sent } = fakeBrutus([
      { type: "propose", call: { tool, args } },
      { type: "reply", reply: "No.", suggestions: [] },
    ]);
    const out = await ask(user, `do ${tool}`, deps(transport));
    if (!out.proposal)
      throw new Error(`${tool} was not proposed: ${JSON.stringify(sent.at(-1)?.payload.steps)}`);
    const done = await confirmWrite(user, out.proposal.token, { secret: SECRET, now: Date.now });
    if (!done.ok) throw new Error(`${tool} failed: ${done.message}`);
    return { summary: out.proposal.summary, text: done.result.text };
  }

  it("deals, contacts, leads, accounts and owners", async () => {
    const created = await run(rep, "create_deal", {
      accountId,
      name: "Backup add-on",
      amount: 50000,
      closeDate: "2027-06-30",
    });
    expect(created.summary).toContain("Backup add-on");
    const deal = await org.db.opportunity.findFirstOrThrow({ where: { name: "Backup add-on" } });
    expect(deal).toMatchObject({ amount: 50_000_00, ownerId: rep.id });

    await run(rep, "update_deal", { dealId: deal.id, amount: 65000, budgetConfirmed: true });
    expect(await org.db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({
      amount: 65_000_00,
      budgetConfirmed: true,
      name: "Backup add-on",
    });

    await run(rep, "move_deal", { dealId: deal.id, stage: "CLOSED_LOST", lostReason: "Price" });
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).stage).toBe(
      "CLOSED_LOST",
    );

    await run(rep, "create_contact", {
      accountId,
      firstName: "Mutale",
      lastName: "Phiri",
      title: "CFO",
    });
    const contact = await org.db.contact.findFirstOrThrow({
      where: { accountId, lastName: "Phiri" },
    });
    await run(rep, "update_contact", { contactId: contact.id, title: "CEO", stance: "SUPPORTER" });
    expect(await org.db.contact.findUniqueOrThrow({ where: { id: contact.id } })).toMatchObject({
      title: "CEO",
      stance: "SUPPORTER",
      firstName: "Mutale",
    });

    await run(rep, "update_account", { accountId, city: "Ndola" });
    expect(await org.db.account.findUniqueOrThrow({ where: { id: accountId } })).toMatchObject({
      city: "Ndola",
      sector: "MINING",
    });

    await run(rep, "create_lead", {
      company: `${TAG} Chingola Water`,
      contactName: "Bwalya Mwale",
    });
    const lead = await org.db.lead.findFirstOrThrow({
      where: { company: `${TAG} Chingola Water` },
    });
    expect(lead.ownerId).toBe(rep.id);
    await run(rep, "update_lead", { leadId: lead.id, status: "CONTACTED" });
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
      "CONTACTED",
    );

    await run(manager, "reassign_owner", {
      recordType: "deal",
      recordId: dealId,
      userId: rival.id,
    });
    expect((await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } })).ownerId).toBe(
      rival.id,
    );

    await run(rep, "convert_lead", {
      leadId: lead.id,
      dealName: "Water telemetry",
      amount: 30000,
      closeDate: "2027-05-01",
      sector: "ENERGY",
    });
    expect((await org.db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe(
      "CONVERTED",
    );

    await run(rep, "delete_contact", { contactId: contact.id });
    expect(await org.db.contact.count({ where: { id: contact.id } })).toBe(0);
  });

  it("admin tools stay admin-only at confirm time", async () => {
    const { transport } = fakeBrutus([
      {
        type: "propose",
        call: { tool: "invite_member", args: { email: "new@kitwe.zm", role: "REP" } },
      },
    ]);
    // A rep is never offered the tool, so the proposal is refused before any card.
    const out = await ask(rep, "Invite new@kitwe.zm", deps(transport));
    expect(out.proposal).toBeNull();
  });
});
