// assistant module - Brutus chat (E5-08).
//
// Read queries: the facts behind an answer, each through the same row-level filters the screens
// use (src/lib/rbac.ts), so Brutus never tells a user about a record they could not open.

import "server-only";

import type { SessionUser } from "@/lib/auth-session";
import { accountReadFilter, can, opportunityReadFilter } from "@/lib/rbac";
import { getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { productAnswerFor } from "@/modules/answers/queries";
import { campaignSuggestions, todayContacts } from "@/modules/campaigns/queries";

import { getAccountOverview } from "@/modules/accounts/queries";
import { listRenewals } from "@/modules/contracts/queries";
import { getScoreView, listAccountDeals, listFocus } from "@/modules/intelligence/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { openStages } from "@/modules/pipeline/service";
import { OPEN_STAGE_FILTER } from "@/modules/pipeline/types";

import {
  accountAnswer,
  defineAnswer,
  detectIntent,
  findNamed,
  focusAnswer,
  greetingAnswer,
  helpAnswer,
  mentionedStage,
  noAccessAnswer,
  noAccountAnswer,
  noDealAnswer,
  renewalsAnswer,
  scoreAnswer,
  smallTalkAnswer,
  stagesAnswer,
  unknownAnswer,
  whichDealAnswer,
  type DealChoice,
  type StageFact,
} from "./service";
import type { ChatAnswer, PageContext } from "./types";

/** Enough for any one organisation's records; names are matched in memory. */
const NAME_SCAN = 2000;

type Named = { id: string; name: string };

const dealOnPage = (ctx: PageContext) =>
  ctx.path.startsWith("/pipeline") && ctx.openId && ctx.openId !== "new" ? ctx.openId : null;
const accountOnPage = (ctx: PageContext) =>
  ctx.path.startsWith("/accounts") && ctx.openId ? ctx.openId : null;

/** The deals and accounts the user can see, by name, for matching against the question. */
async function visibleNames(user: SessionUser) {
  const db = tenantDb(user.organisationId);
  const [deals, accounts] = await Promise.all([
    db.opportunity.findMany({
      where: opportunityReadFilter(user),
      select: { id: true, name: true, accountId: true },
      orderBy: { updatedAt: "desc" },
      take: NAME_SCAN,
    }),
    db.account.findMany({
      where: accountReadFilter(user),
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: NAME_SCAN,
    }),
  ]);
  return { deals, accounts };
}

/** Answers one question from the user's records. Never throws on a question it cannot place. */
export async function answerQuestion(
  user: SessionUser,
  question: string,
  ctx: PageContext,
  now: Date = new Date(),
): Promise<ChatAnswer> {
  const intent = detectIntent(question, ctx);
  const product = await knowledgeAnswer(user, question, ctx);
  if (product) return product;
  if (intent.kind === "greeting") return greetingAnswer(user.name.split(/\s+/)[0] || user.name);
  if (intent.kind === "help") return helpAnswer();
  if (intent.kind === "define") return defineAnswer(intent.term);
  if (intent.kind === "smalltalk") return smallTalkAnswer(intent.topic);
  if (intent.kind === "unknown") return unknownAnswer();
  if (!can(user, "records.view")) return noAccessAnswer();

  switch (intent.kind) {
    case "focus": {
      const { items } = await listFocus(user, now);
      return focusAnswer(items);
    }
    case "renewals": {
      const rows = await listRenewals(user, now);
      return renewalsAnswer(rows, (await getOrganisationLocale(user.organisationId)).currency);
    }
    case "contact":
      return contactFor(user, now);
    case "stages":
      return stagesFor(user, question);
    case "score":
      return scoreFor(user, question, ctx, now);
    case "account":
      return accountFor(user, question, ctx, intent.soft);
  }
}

/** The people to contact today and the campaigns worth running, as links. */
async function contactFor(user: SessionUser, now: Date): Promise<ChatAnswer> {
  if (!can(user, "engagement.log")) return noAccessAnswer();
  const [people, campaigns] = await Promise.all([
    todayContacts(user, now),
    campaignSuggestions(user, now),
  ]);
  if (!people.length && !campaigns.length)
    return {
      text: "Nobody needs a message right now: no new leads, renewals, stalled deals or quiet key accounts.",
      links: [],
      followUps: ["What should I focus on?"],
    };
  const top = campaigns.slice(0, 3);
  const text = [
    people.length
      ? `Start with ${people
          .slice(0, 3)
          .map((p) => `${p.name} (${p.reason.toLowerCase()})`)
          .join(", ")}.`
      : "",
    top.length
      ? `Campaigns worth running: ${top.map((c) => `${c.title.toLowerCase()} (${c.count})`).join(", ")}. Open one and I will help write it.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    text,
    links: [
      ...people.slice(0, 5).map((p) => ({ label: p.name, detail: p.reason, href: p.href })),
      ...top.map((c) => ({
        label: c.title,
        detail: `${c.count} ${c.count === 1 ? "person" : "people"}`,
        href: `/messages?campaign=${c.key}`,
      })),
    ],
    followUps: ["What should I focus on?", "Which contracts are up for renewal?"],
  };
}

async function stagesFor(user: SessionUser, question: string): Promise<ChatAnswer> {
  const db = tenantDb(user.organisationId);
  const [stages, deals] = await Promise.all([
    getStageConfig(db),
    db.opportunity.findMany({
      where: { stage: OPEN_STAGE_FILTER, ...opportunityReadFilter(user) },
      select: {
        id: true,
        name: true,
        stage: true,
        amount: true,
        weightedValue: true,
        account: { select: { name: true } },
      },
      orderBy: [{ amount: "desc" }, { id: "asc" }],
      take: 5000,
    }),
  ]);
  const open = openStages(stages);
  const only = mentionedStage(question, Object.fromEntries(open.map((s) => [s.stage, s.name])));
  const rows: StageFact[] = open.map(({ stage, name }) => {
    const inStage = deals.filter((d) => d.stage === stage);
    return {
      stage,
      label: name,
      count: inStage.length,
      amount: inStage.reduce((s, d) => s + d.amount, 0),
      weighted: inStage.reduce((s, d) => s + d.weightedValue, 0),
    };
  });
  const top = deals
    .filter((d) => !only || d.stage === only)
    .slice(0, 3)
    .map((d) => ({ id: d.id, name: d.name, account: d.account.name, amount: d.amount }));
  return stagesAnswer(rows, top, only, (await getOrganisationLocale(user.organisationId)).currency);
}

async function scoreFor(
  user: SessionUser,
  question: string,
  ctx: PageContext,
  now: Date,
): Promise<ChatAnswer> {
  const { deals, accounts } = await visibleNames(user);
  let dealId: string | null = findNamed(question, deals)[0]?.id ?? null;
  let account: Named | null = null;
  if (!dealId) {
    account =
      findNamed(question, accounts)[0] ?? accounts.find((a) => a.id === accountOnPage(ctx)) ?? null;
    if (!account) dealId = dealOnPage(ctx);
  }
  if (account) {
    const open: DealChoice[] = await listAccountDeals(user, account.id);
    if (open.length === 0) {
      return {
        text: `${account.name} has no open deals, so there is no score to explain.`,
        links: [],
        followUps: [`Tell me about ${account.name}`],
      };
    }
    if (open.length > 1) return whichDealAnswer(account.name, open);
    dealId = open[0]!.id;
  }
  if (!dealId) return noDealAnswer();

  const view = await getScoreView(user, dealId, now).catch(() => null);
  const name = deals.find((d) => d.id === dealId)?.name;
  if (!view || !name) return noDealAnswer();
  return scoreAnswer({
    id: dealId,
    name,
    grade: view.grade,
    score: view.score,
    stage: view.summary.stage,
    start: view.summary.start,
    worst: view.summary.worst,
    others: view.summary.others,
    gradeNote: view.gradeNote,
    actions: view.actions,
  });
}

async function accountFor(
  user: SessionUser,
  question: string,
  ctx: PageContext,
  soft: boolean,
): Promise<ChatAnswer> {
  const { deals, accounts } = await visibleNames(user);
  const named = findNamed(question, accounts)[0]?.id ?? findNamed(question, deals)[0]?.accountId;
  // "How is the weather?" names no record: it is not about the account that happens to be open.
  if (soft && !named) return unknownAnswer();
  const pageDeal = deals.find((d) => d.id === dealOnPage(ctx));
  const accountId = named ?? accountOnPage(ctx) ?? pageDeal?.accountId ?? null;
  if (!accountId) return noAccountAnswer();
  const [overview, open] = await Promise.all([
    getAccountOverview(user, accountId),
    listAccountDeals(user, accountId),
  ]);
  if (!overview) return noAccountAnswer();
  return accountAnswer(
    { ...overview, sector: overview.sectorName },
    open,
    (await getOrganisationLocale(user.organisationId)).currency,
  );
}

/** Intents the knowledge base never takes: they are not questions about a record or a product. */
const NOT_A_QUESTION = new Set(["greeting", "help", "smalltalk", "define"]);

/**
 * E16-02: the product intent. A question about a product, a price, a service level, a
 * prerequisite or a competitor is answered from the organisation's knowledge base, with the
 * sheet or card it came from as links. Null when the question is for the records instead.
 */
export async function knowledgeAnswer(
  user: SessionUser,
  question: string,
  ctx: PageContext,
): Promise<ChatAnswer | null> {
  const intent = detectIntent(question, ctx);
  if (NOT_A_QUESTION.has(intent.kind)) return null;
  if (!can(user, "records.view")) return null;
  const recordsCanAnswer = intent.kind !== "unknown" && !(intent.kind === "account" && intent.soft);
  const answer = await productAnswerFor(user, question, recordsCanAnswer).catch(() => null);
  if (!answer) return null;
  return {
    text: answer.text,
    links: answer.sources,
    followUps: answer.found ? [] : ["Which deals need attention?"],
  };
}
