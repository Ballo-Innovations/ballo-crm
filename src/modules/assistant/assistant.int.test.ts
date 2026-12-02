import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { formatZMWCompact } from "@/lib/money";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { answerQuestion } from "./queries";

// E5-08: Brutus answers from the asker's own records, through the same row filters as the
// screens; it never names a deal or account the user could not open.
const TAG = `bc${Date.now().toString(36)}`;
const DAY = 86_400_000;
const NOW = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
const PIPE = { path: "/pipeline", openId: null };

let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let rival: SessionUser;
let manager: SessionUser;
let stranger: SessionUser;
let accountId = "";
let dealId = "";
let rivalDealId = "";

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  rep = await org.user("rep", "REP", null);
  rival = await org.user("rival", "REP", null);
  manager = await org.user("manager", "MANAGER", null);
  stranger = await other.user("stranger", "ADMIN", null);

  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Mills`, sector: "ENERGY", city: "Kafue", ownerId: rep.id },
  });
  accountId = account.id;
  const deal = await org.db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} Mill Fibre`,
      amount: 250_000_00,
      weightedValue: 100_000_00,
      stage: "NEGOTIATE",
      ownerId: rep.id,
      closeDate: new Date(NOW.getTime() + 10 * DAY),
      lastActivityAt: new Date(NOW.getTime() - 2 * DAY),
    },
  });
  dealId = deal.id;

  const rivalAccount = await org.db.account.create({
    data: { name: `${TAG} Secret Co`, sector: "MINING", ownerId: rival.id },
  });
  rivalDealId = (
    await org.db.opportunity.create({
      data: {
        accountId: rivalAccount.id,
        name: `${TAG} Hidden Deal`,
        amount: 90_000_00,
        weightedValue: 50_000_00,
        stage: "QUALIFY",
        ownerId: rival.id,
        closeDate: new Date(NOW.getTime() + 60 * DAY),
        lastActivityAt: NOW,
      },
    })
  ).id;
});

/** The deals' weighted values as stored now: viewing a score rescores the deal and updates it. */
async function weighted() {
  const rows = await org.db.opportunity.findMany({
    where: { id: { in: [dealId, rivalDealId] } },
    select: { id: true, weightedValue: true },
  });
  const of = (id: string) => rows.find((r) => r.id === id)!.weightedValue;
  return { mine: of(dealId), rivals: of(rivalDealId) };
}

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("answerQuestion", () => {
  it("greets by first name without touching records", async () => {
    const a = await answerQuestion(rep, "Hi Brutus", PIPE, NOW);
    expect(a.text).toMatch(/^Hi /);
    expect(a.followUps.length).toBeGreaterThan(0);
  });

  it("lists a rep's own Focus List, never a teammate's deal", async () => {
    const a = await answerQuestion(rep, "Which deals need attention?", PIPE, NOW);
    expect(a.links.map((l) => l.href)).toContain(`/pipeline?open=${dealId}`);
    expect(a.links.map((l) => l.href)).not.toContain(`/pipeline?open=${rivalDealId}`);
  });

  it("explains a named deal's grade from its stored score", async () => {
    const a = await answerQuestion(rep, `Why is ${TAG} Mill Fibre graded like that?`, PIPE, NOW);
    expect(a.text).toMatch(
      new RegExp(`^${TAG} Mill Fibre is (Platinum|Gold|Silver|Bronze) at \\d+ out of 100\\.`),
    );
    expect(a.links[0]!.href).toBe(`/pipeline?open=${dealId}&tab=score`);
  });

  it("explains the deal open on the page when none is named", async () => {
    const a = await answerQuestion(
      rep,
      "Why does this deal have its grade?",
      {
        path: "/pipeline",
        openId: dealId,
      },
      NOW,
    );
    expect(a.text.startsWith(`${TAG} Mill Fibre is`)).toBe(true);
  });

  it("does not explain a deal the user cannot see, even by name or open id", async () => {
    const named = await answerQuestion(rep, `Why is ${TAG} Hidden Deal Bronze?`, PIPE, NOW);
    expect(named.text).toMatch(/^Which deal do you mean/);
    const opened = await answerQuestion(
      rep,
      "Why is this deal Bronze?",
      {
        path: "/pipeline",
        openId: rivalDealId,
      },
      NOW,
    );
    expect(opened.text).toMatch(/^Which deal do you mean/);
    const otherOrg = await answerQuestion(stranger, `Why is ${TAG} Mill Fibre Bronze?`, PIPE, NOW);
    expect(otherOrg.text).toMatch(/^Which deal do you mean/);
  });

  it("summarises the pipeline a manager can see, and one stage", async () => {
    const w = await weighted();
    const all = await answerQuestion(manager, "Summarise my pipeline", PIPE, NOW);
    expect(all.text).toBe(
      [
        `You have 2 open deals worth K340K, ${formatZMWCompact(w.mine + w.rivals)} weighted.`,
        "Qualify: 1 deal, K90K",
        "Negotiate: 1 deal, K250K",
        "The biggest:",
      ].join("\n"),
    );
    const one = await answerQuestion(manager, "How many deals are in Negotiate?", PIPE, NOW);
    expect(one.text).toBe(
      `Negotiate has 1 open deal worth K250K, ${formatZMWCompact(w.mine)} weighted. The biggest:`,
    );
    expect(one.links.map((l) => l.label)).toEqual([`${TAG} Mill Fibre`]);
  });

  it("a rep's pipeline summary counts only what they can see", async () => {
    const w = await weighted();
    const a = await answerQuestion(rep, "Summarise my pipeline", PIPE, NOW);
    expect(a.text.split("\n")[0]).toBe(
      `You have 1 open deal worth K250K, ${formatZMWCompact(w.mine)} weighted.`,
    );
  });

  it("does not mistake an off-topic 'how is' for the open account", async () => {
    const a = await answerQuestion(
      rep,
      "how is the weather?",
      {
        path: "/accounts",
        openId: accountId,
      },
      NOW,
    );
    expect(a.text).toMatch(/^That's outside what I can see/);
    expect(a.links).toEqual([]);
  });

  it("answers 'how is <account>' when it names one the user can see", async () => {
    const a = await answerQuestion(rep, `How is ${TAG} Kafue Mills doing?`, PIPE, NOW);
    expect(a.text.startsWith(`${TAG} Kafue Mills (Energy, Kafue) is owned by`)).toBe(true);
    const hidden = await answerQuestion(rep, `How is ${TAG} Secret Co doing?`, PIPE, NOW);
    expect(hidden.text).toMatch(/^That's outside what I can see/);
  });

  it("answers small talk and unknown questions without touching records", async () => {
    expect((await answerQuestion(rep, "How are you?", PIPE, NOW)).text).toMatch(/^All good/);
    expect((await answerQuestion(rep, "tell me a joke", PIPE, NOW)).text).toMatch(
      /^That's outside what I can see/,
    );
  });

  it("describes the account open on Accounts", async () => {
    const w = await weighted();
    const a = await answerQuestion(
      rep,
      "Summarise this account",
      {
        path: "/accounts",
        openId: accountId,
      },
      NOW,
    );
    expect(a.text).toMatch(new RegExp(`^${TAG} Kafue Mills \\(Energy, Kafue\\) is owned by`));
    expect(a.text).toContain(`1 open deal worth K250K (${formatZMWCompact(w.mine)} weighted)`);
    expect(a.links[0]!.href).toBe(`/accounts?open=${accountId}`);
  });

  it("says when no contracts are up for renewal", async () => {
    const a = await answerQuestion(rep, "Which contracts are up for renewal?", PIPE, NOW);
    expect(a.text).toBe("No signed contracts end in the next 90 days.");
  });
});
