import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { NarrativeDeps, Transport } from "@/lib/narrative-client";
import { runAgentTurn, type AgentDeps } from "@/modules/agent/loop";
import { answerQuestion, knowledgeAnswer } from "@/modules/assistant/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { resolveGap } from "./mutations";
import { answerFromKnowledge, listGaps, productAnswerFor } from "./queries";

// E16-02 against a real database: an answer comes only from the asker's own organisation's
// knowledge base, an unanswered question becomes a gap admins can close, and a failing or
// unsafe Brutus reply is replaced by the passages. No test calls Brutus.
const TAG = `ans${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PIPE = { path: "/pipeline", openId: null };
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let outsider: SessionUser;

const FIBRE = `${TAG} Metro Fibre`;

/** A fake Brutus that answers every call with one text, and counts the calls. */
function brutus(text: string | null) {
  const calls: unknown[] = [];
  const transport: Transport = async ({ body }) => {
    calls.push(body);
    if (text === null) throw new Error("connect ECONNREFUSED");
    return { status: 200, body: { success: true, data: { text }, metadata: { model: "fake" } } };
  };
  const deps: Partial<NarrativeDeps> = {
    env: { url: "https://brutus.test", apiKey: "fake-key" },
    transport,
    warn: () => undefined,
  };
  return { deps, calls };
}

const NO_KEY: Partial<NarrativeDeps> = {
  env: { url: undefined, apiKey: undefined },
  warn: () => undefined,
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  rep = await org.user("rep", "REP");
  outsider = await other.user("adm", "ADMIN");

  await org.db.product.create({
    data: {
      code: "MF",
      name: FIBRE,
      category: "Connectivity",
      listPrice: 36_000_00,
      setupFee: 2_500_00,
      summary: "A fibre line into the building.",
      sla: "99.5% uptime a month, with a fault fixed within 8 hours.",
    },
  });
  await org.db.productFaq.create({
    data: {
      productCode: "MF",
      position: 0,
      question: "How long does installation take?",
      answer: "About 21 working days after the site survey.",
    },
  });
  await org.db.priceRule.create({
    data: {
      productCode: "MF",
      kind: "TERM",
      config: { steps: [{ minMonths: 24, bps: 500 }] },
      active: true,
    },
  });
  await org.db.competitor.create({
    data: { name: `${TAG} Skyreach`, positioning: "Lead with our fix time." },
  });
  // The other organisation sells a product of the same name at another price.
  await other.db.product.create({
    data: {
      code: "MF",
      name: FIBRE,
      category: "Connectivity",
      listPrice: 99_000_00,
      sla: "97% uptime a month.",
    },
  });
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

const ctx = (user: SessionUser) => ({
  organisationId: user.organisationId,
  askedById: user.id,
  channel: "chat",
});

describe("answering from the knowledge base", () => {
  it("answers with the passages and their source when Brutus cannot be used", async () => {
    const a = await answerFromKnowledge(ctx(rep), `What is the SLA on ${FIBRE}?`, NO_KEY);
    expect(a.found).toBe(true);
    expect(a.ai).toBe(false);
    expect(a.text).toContain("99.5% uptime a month, with a fault fixed within 8 hours.");
    expect(a.sources).toEqual([
      { label: `${FIBRE}: Service level`, detail: "Product sheet", href: "/products?open=MF" },
    ]);
  });

  it("takes the price from the price list and its rules, never from the model", async () => {
    const a = await answerFromKnowledge(ctx(rep), `How much is ${FIBRE}?`, NO_KEY);
    expect(a.text).toContain("K36,000 per unit a year");
    expect(a.text).toContain("setup fee is K2,500");
    expect(a.text).toContain("24 months or more takes 5% off");
    expect(a.sources[0]).toMatchObject({ detail: "Price list" });
  });

  it("uses Brutus's wording when it says only what the passages say, and caches it", async () => {
    const fake = brutus(`${FIBRE} has 99.5% uptime a month and a fault is fixed within 8 hours.`);
    const question = `What uptime does ${FIBRE} have?`;
    const first = await answerFromKnowledge(ctx(rep), question, fake.deps);
    expect(first).toMatchObject({ found: true, ai: true });
    expect(first.text).toBe(
      `${FIBRE} has 99.5% uptime a month and a fault is fixed within 8 hours.`,
    );
    const again = await answerFromKnowledge(ctx(rep), question, fake.deps);
    expect(again.text).toBe(first.text);
    expect(fake.calls).toHaveLength(1);
    const cached = await org.db.aiArtifact.findMany({ where: { kind: "PRODUCT_ANSWER" } });
    expect(cached.map((c) => c.output)).toContain(first.text);
  });

  it("shows the passages when Brutus adds a number that is not in them", async () => {
    const fake = brutus(`${FIBRE} is fixed within 2.75 hours, every time.`);
    const a = await answerFromKnowledge(
      ctx(rep),
      `What is the fix time SLA on ${FIBRE}?`,
      fake.deps,
    );
    expect(fake.calls).toHaveLength(1);
    expect(a.ai).toBe(false);
    expect(a.text).toContain("fixed within 8 hours");
    expect(a.text).not.toContain("2.75");
  });

  it("shows the passages, and does not throw, when Brutus is down", async () => {
    const fake = brutus(null);
    const a = await answerFromKnowledge(
      ctx(rep),
      `What service level comes with ${FIBRE}?`,
      fake.deps,
    );
    expect(a).toMatchObject({ found: true, ai: false });
    expect(a.text).toContain("99.5% uptime");
  });
});

describe("a question nothing answers", () => {
  const question = `What are the prerequisites for ${FIBRE}?`;

  it("says it does not have it, names who to ask, and makes no call", async () => {
    const fake = brutus("It needs a rack.");
    const a = await answerFromKnowledge(ctx(rep), question, fake.deps);
    expect(a.found).toBe(false);
    expect(a.sources).toEqual([]);
    expect(a.text).toMatch(/^I do not have that\./);
    expect(a.text).toContain(`Ask ${admin.name},`);
    expect(fake.calls).toHaveLength(0);
  });

  it("is stored as one gap however often it is asked, for admins to see", async () => {
    await answerFromKnowledge(ctx(rep), question.toUpperCase(), NO_KEY);
    const view = await listGaps(admin);
    expect(view.canEdit).toBe(true);
    const gap = view.open.find((g) => g.question === question);
    expect(gap).toMatchObject({ timesAsked: 2, channel: "chat", askedBy: rep.name });
    expect(
      view.open.filter((g) => g.question.toLowerCase() === question.toLowerCase()),
    ).toHaveLength(1);
  });

  it("is not shown to a rep, and a rep cannot close it", async () => {
    const view = await listGaps(rep);
    expect(view).toEqual({ open: [], closed: [], canEdit: false });
    const gapId = (await listGaps(admin)).open[0]!.id;
    expect((await caught(resolveGap(rep, { id: gapId }))).code).toBe("FORBIDDEN");
  });

  it("is closed by an admin, with an audit row, and reopens when asked again", async () => {
    const gapId = (await listGaps(admin)).open.find((g) => g.question === question)!.id;
    await resolveGap(admin, { id: gapId });
    const closed = await listGaps(admin);
    expect(closed.open.find((g) => g.id === gapId)).toBeUndefined();
    expect(closed.closed.find((g) => g.id === gapId)).toMatchObject({ resolvedBy: admin.name });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "KnowledgeGap", entityId: gapId },
    });
    expect(audit).toMatchObject({ action: "resolve", actorId: admin.id });

    await answerFromKnowledge(ctx(rep), question, NO_KEY);
    expect((await listGaps(admin)).open.find((g) => g.id === gapId)).toMatchObject({
      timesAsked: 3,
    });
  });
});

describe("tenant isolation", () => {
  it("answers each organisation from its own sheet and price only", async () => {
    const mine = await answerFromKnowledge(ctx(rep), `What is the SLA on ${FIBRE}?`, NO_KEY);
    const theirs = await answerFromKnowledge(ctx(outsider), `What is the SLA on ${FIBRE}?`, NO_KEY);
    expect(mine.text).toContain("99.5%");
    expect(mine.text).not.toContain("97%");
    expect(theirs.text).toContain("97% uptime");
    expect(theirs.text).not.toContain("99.5%");
    const price = await answerFromKnowledge(ctx(outsider), `How much is ${FIBRE}?`, NO_KEY);
    expect(price.text).toContain("K99,000");
    expect(price.text).not.toContain("K36,000");
  });

  it("does not match a question against another organisation's competitors", async () => {
    const a = await answerFromKnowledge(
      ctx(outsider),
      `How do we compare against ${TAG} Skyreach?`,
      NO_KEY,
    );
    expect(a.found).toBe(false);
  });

  it("keeps gaps to the organisation that asked, and refuses to close another's", async () => {
    await answerFromKnowledge(ctx(outsider), "Do you sell satellite phones?", NO_KEY);
    expect((await listGaps(admin)).open.map((g) => g.question)).not.toContain(
      "Do you sell satellite phones?",
    );
    const theirs = (await listGaps(outsider)).open[0]!;
    expect((await caught(resolveGap(admin, { id: theirs.id }))).code).toBe("NOT_FOUND");
    const mine = (await listGaps(admin)).open[0];
    if (mine) expect((await caught(resolveGap(outsider, { id: mine.id }))).code).toBe("NOT_FOUND");
  });
});

describe("the Brutus chat's product intent", () => {
  it("answers a product question with a link to the sheet", async () => {
    const a = await answerQuestion(rep, `What is the SLA on ${FIBRE}?`, PIPE);
    expect(a.text).toContain("99.5% uptime");
    expect(a.links).toEqual([
      { label: `${FIBRE}: Service level`, detail: "Product sheet", href: "/products?open=MF" },
    ]);
  });

  it("says it does not have an unanswered product question", async () => {
    const a = await answerQuestion(rep, `Which towns have coverage for ${FIBRE}?`, PIPE);
    expect(a.text).toMatch(/^I do not have that\./);
    expect(a.links).toEqual([]);
  });

  it("leaves questions about records, greetings and small talk alone", async () => {
    expect(await knowledgeAnswer(rep, "Which deals need attention?", PIPE)).toBeNull();
    expect(await knowledgeAnswer(rep, "Hi Brutus", PIPE)).toBeNull();
    expect(await knowledgeAnswer(rep, "tell me a joke", PIPE)).toBeNull();
    expect(await productAnswerFor(rep, "Summarise my pipeline", true)).toBeNull();
  });

  it("answers before the tool loop, so no tool result can add to it", async () => {
    const calls: unknown[] = [];
    const deps: AgentDeps = {
      env: { url: "https://brutus.test", apiKey: "fake-key" },
      transport: async ({ body }) => {
        calls.push(body);
        return { status: 500, body: null };
      },
      secret: "test-secret",
      now: Date.now,
      nonce: () => "n",
      rules: (user, question, c) => answerQuestion(user, question, c),
      knowledge: (user, question, c) => knowledgeAnswer(user, question, c),
      warn: () => undefined,
    };
    const reply = await runAgentTurn(
      rep,
      { message: `How much is ${FIBRE}?`, path: "/pipeline", openId: null, history: [] },
      deps,
    );
    expect(reply.text).toContain("K36,000 per unit a year");
    expect(reply.links[0]).toMatchObject({ href: "/products?open=MF" });
    expect(reply.proposal).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
