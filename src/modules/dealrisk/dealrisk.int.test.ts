import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { NarrativeDeps, Transport } from "@/lib/narrative-client";
import { confirmSummary, saveConversation } from "@/modules/conversations/mutations";
import {
  refreshInsights,
  runNightlyJob,
  setInsightDismissed,
} from "@/modules/intelligence/mutations";
import { listInsights } from "@/modules/intelligence/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { dismissRiskFlag, refreshRiskFlags } from "./mutations";
import { dealRiskFlags, riskFlagsByRep } from "./queries";

// E16-06 against a real database: the job raises flags from confirmed conversation summaries
// and the timeline, each with the words that caused it; a flag is dismissed with a reason and
// is not raised again; the score does not move; managers see flags by rep; two organisations
// never see or match each other's data. No test calls Brutus.
const TAG = `dr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const D0 = new Date("2026-11-20T09:00:00Z");
const plus = (days: number) => new Date(D0.getTime() + days * 86_400_000);
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const RIVAL = `${TAG} Skyreach`;
const FOREIGN = `${TAG} Zednet`;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId = "";
let dealId = "";
let peterId = "";
let eventId = "";

const SCRIPT = [
  "Ruth: The price looks high compared with last year.",
  `Ruth: We also spoke to ${RIVAL} and to ${FOREIGN} about this.`,
  "Ruth: We need the line in place by 15 March.",
  "Me: I will send the quote on Friday.",
].join("\n");

const SUMMARY = JSON.stringify({
  summary: [{ text: "The price looks high", passage: 1 }],
  nextSteps: [{ text: "Send the quote on Friday", passage: 4, dueInDays: 2 }],
  objections: [{ text: "The price looks high", passage: 1 }],
  people: [],
});

const transport: Transport = async () => ({
  status: 200,
  body: { success: true, data: { text: SUMMARY }, metadata: { model: "fake" } },
});
const narrative: Partial<NarrativeDeps> = {
  env: { url: "https://brutus.test", apiKey: "fake-key" },
  transport,
  warn: () => undefined,
};
const NO_KEY: Partial<NarrativeDeps> = {
  env: { url: undefined, apiKey: undefined },
  warn: () => undefined,
};

const flags = () =>
  org.db.insight.findMany({
    where: { opportunityId: dealId, dedupeKey: { startsWith: "risk:" } },
    orderBy: { type: "asc" },
  });
const types = async () => (await flags()).filter((f) => !f.dismissed).map((f) => f.type);

/** A confirmed conversation written straight to the tables, for the rules to read. */
async function confirmedTalk(at: Date, text: string, contactId: string | null = null) {
  const event = await org.db.engagementEvent.create({
    data: {
      accountId,
      opportunityId: dealId,
      contactId,
      type: "CALL",
      title: "Call",
      occurredAt: at,
    },
  });
  await org.db.transcript.create({
    data: {
      engagementEventId: event.id,
      segments: [{ at: null, speaker: "Ruth", text }],
      source: "PASTED",
    },
  });
  await org.db.conversationSummary.create({
    data: {
      engagementEventId: event.id,
      summary: text,
      lines: [{ text, segment: 0 }],
      confirmedAt: at,
      confirmedById: rep.id,
    },
  });
  return event.id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Farms`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Fibre`,
        accountId,
        ownerId: rep.id,
        amount: 5_000_000,
        stage: "PROPOSE",
        closeDate: new Date("2027-06-30T00:00:00Z"),
      },
    })
  ).id;
  peterId = (
    await org.db.contact.create({ data: { accountId, firstName: "Peter", lastName: "Banda" } })
  ).id;
  await org.db.competitor.create({ data: { name: RIVAL } });
  // The other organisation tracks a competitor this one does not.
  await other.db.competitor.create({ data: { name: FOREIGN } });
}, 120_000);

afterAll(async () => {
  await org?.remove();
  await other?.remove();
});

describe("raising flags", () => {
  it("raises nothing from a summary nobody has confirmed", async () => {
    const saved = await saveConversation(
      rep,
      { type: "opportunity", id: dealId, kind: "CALL", title: "Pricing call", notes: SCRIPT },
      null,
      { narrative },
      D0,
    );
    expect(saved).toMatchObject({ transcript: true, summary: true });
    eventId = saved.eventId;
    expect(await refreshRiskFlags(org.db, plus(10))).toEqual({ deals: 0, raised: 0, cleared: 0 });
    expect(await flags()).toEqual([]);
  });

  it("raises the flags a confirmed summary supports, each with the words that caused it", async () => {
    const before = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    await confirmSummary(rep, { eventId }, D0);

    const rows = await flags();
    expect(rows.map((f) => f.type)).toEqual([
      "RISK_COMPETITOR_NAMED",
      "RISK_DATE_BEFORE_CLOSE",
      "RISK_NEXT_STEP_NO_TASK",
    ]);
    const quote = Object.fromEntries(rows.map((f) => [f.type, f.sourceQuote]));
    expect(quote.RISK_COMPETITOR_NAMED).toBe(
      `Ruth: We also spoke to ${RIVAL} and to ${FOREIGN} about this.`,
    );
    expect(quote.RISK_DATE_BEFORE_CLOSE).toBe("Ruth: We need the line in place by 15 March.");
    expect(quote.RISK_NEXT_STEP_NO_TASK).toBe("Me: I will send the quote on Friday.");
    expect(rows.every((f) => f.accountId === accountId && f.severity === "WARNING")).toBe(true);
    expect(rows.every((f) => f.linkHref === `/pipeline?open=${dealId}`)).toBe(true);
    // The other organisation's competitor is in the same sentence and is not matched.
    expect(rows.some((f) => f.title.includes(FOREIGN))).toBe(false);

    // Flags are advice: the score and grade stay as they were.
    const after = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    expect({ score: after.score, grade: after.grade }).toEqual({
      score: before.score,
      grade: before.grade,
    });
  });

  it("the nightly job adds the price flag after five days, and never raises a flag twice", async () => {
    await runNightlyJob({ actor: null, organisationId: org.id, now: plus(6), deps: NO_KEY });
    expect(await types()).toEqual([
      "RISK_COMPETITOR_NAMED",
      "RISK_DATE_BEFORE_CLOSE",
      "RISK_NEXT_STEP_NO_TASK",
      "RISK_PRICE_NO_FOLLOW_UP",
    ]);
    const price = (await flags()).find((f) => f.type === "RISK_PRICE_NO_FOLLOW_UP")!;
    expect(price.sourceQuote).toBe("Ruth: The price looks high compared with last year.");
    expect(await refreshRiskFlags(org.db, plus(6))).toEqual({ deals: 1, raised: 0, cleared: 0 });
    // Rebuilding the insights feed leaves the flags alone, and the feed does not list them.
    await refreshInsights(org.db, plus(6));
    expect(await flags()).toHaveLength(4);
    const feed = await listInsights(admin, { severity: null }, plus(6));
    expect(feed.items.some((i) => i.type.startsWith("RISK_"))).toBe(false);
  });
});

describe("dismissing a flag", () => {
  let flagId = "";

  it("needs a reason and the deal's owner or a manager", async () => {
    flagId = (await flags()).find((f) => f.type === "RISK_COMPETITOR_NAMED")!.id;
    expect((await caught(dismissRiskFlag(rep, { id: flagId, reason: " " }))).fields).toEqual({
      reason: "Say why this flag does not apply.",
    });
    expect((await caught(dismissRiskFlag(readonly, { id: flagId, reason: "Not real" }))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(dismissRiskFlag(rep2, { id: flagId, reason: "Not mine" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(dismissRiskFlag(outsider, { id: flagId, reason: "Not ours" }))).code).toBe(
      "NOT_FOUND",
    );
    // The feed's own dismiss, which takes no reason, does not reach a risk flag.
    expect((await caught(setInsightDismissed(rep, flagId, true))).code).toBe("NOT_FOUND");
  });

  it("keeps the reason, who and when, audits it, and does not raise the flag again", async () => {
    const out = await dismissRiskFlag(
      rep,
      { id: flagId, reason: "They only asked for a price, we are preferred" },
      plus(6),
    );
    expect(out).toMatchObject({ id: flagId, dismissed: true });
    const row = await org.db.insight.findUniqueOrThrow({ where: { id: flagId } });
    expect(row).toMatchObject({
      dismissed: true,
      dismissedReason: "They only asked for a price, we are preferred",
      dismissedById: rep.id,
      dismissedAt: plus(6),
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Insight", entityId: flagId, action: "UPDATE", actorId: rep.id },
    });
    expect(audit).not.toBeNull();
    expect((await caught(dismissRiskFlag(rep, { id: flagId, reason: "Again" }))).message).toBe(
      "This flag has already been dismissed.",
    );

    expect(await refreshRiskFlags(org.db, plus(7))).toEqual({ deals: 1, raised: 0, cleared: 0 });
    expect(await types()).not.toContain("RISK_COMPETITOR_NAMED");
    expect(await flags()).toHaveLength(4);
  });

  it("shows a deal's open flags first, then the dismissed one with its reason", async () => {
    const view = await dealRiskFlags(rep, dealId);
    expect(view.canDismiss).toBe(true);
    // Open flags come first (newest first), the dismissed one last.
    expect(view.flags.map((f) => f.dismissed)).toEqual([false, false, false, true]);
    expect(view.flags[0]!.rule).toBe("PRICE_NO_FOLLOW_UP");
    expect(
      view.flags
        .slice(0, 3)
        .map((f) => f.rule)
        .sort(),
    ).toEqual(["DATE_BEFORE_CLOSE", "NEXT_STEP_NO_TASK", "PRICE_NO_FOLLOW_UP"]);
    expect(view.flags[3]!.rule).toBe("COMPETITOR_NAMED");
    const dismissed = view.flags.at(-1)!;
    expect(dismissed).toMatchObject({
      label: "A competitor was named",
      dismissedReason: "They only asked for a price, we are preferred",
      dismissedBy: rep.name,
    });
    expect((await dealRiskFlags(manager, dealId)).canDismiss).toBe(true);
    expect((await dealRiskFlags(readonly, dealId)).canDismiss).toBe(false);
    expect((await caught(dealRiskFlags(rep2, dealId))).code).toBe("NOT_FOUND");
    expect((await caught(dealRiskFlags(outsider, dealId))).code).toBe("NOT_FOUND");
  });
});

describe("clearing flags and the remaining rules", () => {
  it("clears the price and next-step flags once a task is added", async () => {
    await org.db.task.create({
      data: {
        title: "Send the quote",
        dueAt: plus(9),
        ownerId: rep.id,
        opportunityId: dealId,
        createdAt: plus(7),
      },
    });
    expect(await refreshRiskFlags(org.db, plus(8), { opportunityId: dealId })).toEqual({
      deals: 1,
      raised: 0,
      cleared: 2,
    });
    expect(await types()).toEqual(["RISK_DATE_BEFORE_CLOSE"]);
  });

  it("flags three conversations in a row without a decision-maker, and clears it when one joins", async () => {
    await confirmedTalk(plus(8), "Thank you for the visit.");
    await confirmedTalk(plus(9), "We are still reviewing it.");
    await refreshRiskFlags(org.db, plus(9));
    const flag = (await flags()).find((f) => f.type === "RISK_NO_DECISION_MAKER")!;
    expect(flag.body).toContain("no economic buyer yet");
    expect(flag.sourceQuote).toContain("29 Nov 2026: Ruth");

    await org.db.committeeMember.create({
      data: { opportunityId: dealId, contactId: peterId, role: "ECONOMIC_BUYER" },
    });
    await confirmedTalk(plus(10), "Peter joined and asked about support.", peterId);
    const out = await refreshRiskFlags(org.db, plus(10));
    expect(out.cleared).toBe(1);
    expect(await types()).toEqual(["RISK_DATE_BEFORE_CLOSE"]);
  });

  it("drops a deal's open flags when it is no longer open", async () => {
    await org.db.opportunity.update({ where: { id: dealId }, data: { stage: "CLOSED_WON" } });
    const out = await refreshRiskFlags(org.db, plus(11));
    expect(out).toEqual({ deals: 0, raised: 0, cleared: 1 });
    // The dismissed flag stays as the record of why.
    expect((await flags()).map((f) => [f.type, f.dismissed])).toEqual([
      ["RISK_COMPETITOR_NAMED", true],
    ]);
    await org.db.opportunity.update({ where: { id: dealId }, data: { stage: "PROPOSE" } });
    await refreshRiskFlags(org.db, plus(11));
  });
});

describe("flags by rep and two organisations", () => {
  it("shows managers the open flags grouped by the deal's rep", async () => {
    const view = await riskFlagsByRep(manager);
    expect(view.total).toBe(1);
    expect(view.reps).toEqual([
      {
        ownerId: rep.id,
        ownerName: rep.name,
        flags: [
          {
            id: expect.any(String) as string,
            rule: "DATE_BEFORE_CLOSE",
            title: expect.stringContaining("the buyer needs it by 15 Mar 2027") as string,
            quote: "Ruth: We need the line in place by 15 March.",
            dealId,
            dealName: `${TAG} Fibre`,
          },
        ],
      },
    ]);
    expect((await caught(riskFlagsByRep(rep))).code).toBe("FORBIDDEN");
  });

  it("another organisation sees none of it, and its job leaves these flags alone", async () => {
    expect(await riskFlagsByRep(outsider)).toEqual({ reps: [], total: 0 });
    const before = await flags();
    expect(await refreshRiskFlags(other.db, plus(12))).toEqual({ deals: 0, raised: 0, cleared: 0 });
    expect(await flags()).toEqual(before);
    expect(await other.db.insight.count({ where: { dedupeKey: { startsWith: "risk:" } } })).toBe(0);
  });
});
