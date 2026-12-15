// agent module - the turn loop (E5-09, ADR-006).
//
// BalloCRM runs the loop: it sends Brutus the message, the page context, the recent turns and
// the user's tool catalog; Brutus answers with reads to run, one write to propose, or a reply.
// Reads run here as the user and go back as steps. A write is never run here: it becomes a
// signed proposal the user confirms in the island (`confirmWrite`). A reply is checked against
// the turn's tool results; on a failed check Brutus gets one more try, then the template.
// With no Brutus key, or on any Brutus error or timeout, the rule-based assistant answers.
// Nothing here throws.

import "server-only";

import { getIndustryView } from "@/modules/industry/queries";
import { vocabularyPromptLine } from "@/modules/industry/service";

import { randomUUID } from "node:crypto";

import type { SessionUser } from "@/lib/auth-session";
import { AppError } from "@/lib/errors";
import { fetchTransport } from "@/lib/llm";
import { BRUTUS_PRODUCT_ID, type Transport } from "@/lib/narrative-client";
import { tenantDb } from "@/lib/tenant-db";
import { formHrefFor } from "@/modules/assist/service";
import { answerQuestion, knowledgeAnswer } from "@/modules/assistant/queries";
import type { AnswerLink, ChatAnswer, PageContext } from "@/modules/assistant/types";

import {
  CALL_TIMEOUT_MS,
  MAX_ROUNDS,
  MAX_STEPS,
  TURN_BUDGET_MS,
  checkAgentReply,
  readDecision,
  signProposal,
  templateAnswer,
  verifyProposal,
} from "./service";
import { catalogFor, toolByName, type ToolDef } from "./tools";
import {
  MAX_HISTORY,
  agentInputSchema,
  type AgentInput,
  type AgentReply,
  type ConfirmResult,
  type ToolStep,
} from "./types";

/** The Brutus task for one copilot decision. */
export const BRUTUS_AGENT_TASK = "crm-agent-turn";

export type AgentDeps = {
  env: { url: string | undefined; apiKey: string | undefined };
  transport: Transport;
  /** Signs proposals: the app's AUTH_SECRET. */
  secret: string;
  now: () => number;
  nonce: () => string;
  /** The rule-based assistant, used without Brutus. */
  rules: (user: SessionUser, question: string, ctx: PageContext) => Promise<ChatAnswer>;
  warn: (message: string) => void;
  /**
   * E16-02: the product intent. A question for the knowledge base is answered from it, under
   * `acceptGrounded`, before any tool runs. Tests that are not about it leave it out.
   */
  knowledge?: (user: SessionUser, question: string, ctx: PageContext) => Promise<ChatAnswer | null>;
  turnBudgetMs?: number;
  callTimeoutMs?: number;
};

export function defaultAgentDeps(): AgentDeps {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new AppError("INTERNAL", "AUTH_SECRET is not set.");
  return {
    env: {
      url: process.env.BRUTUS_API_URL || undefined,
      apiKey: process.env.BRUTUS_API_KEY || undefined,
    },
    transport: fetchTransport,
    secret,
    now: Date.now,
    nonce: randomUUID,
    rules: (user, question, ctx) => answerQuestion(user, question, ctx),
    knowledge: (user, question, ctx) => knowledgeAnswer(user, question, ctx),
    warn: (message) => process.stderr.write(`${message}\n`),
  };
}

const errorText = (err: unknown) =>
  err instanceof AppError ? err.message : "That did not work on our side.";

/** What is open on the page, by name, so "this deal" means something to Brutus. */
async function openRecord(user: SessionUser, ctx: PageContext) {
  if (!ctx.openId || ctx.openId === "new") return null;
  const db = tenantDb(user.organisationId);
  try {
    if (ctx.path.startsWith("/pipeline")) {
      const deal = toolByName("get_deal");
      const out = deal ? await deal.run(user, { dealId: ctx.openId }, new Date()) : null;
      const d = out?.data as { deal?: string; account?: string; accountId?: string } | undefined;
      return d?.deal
        ? {
            type: "deal",
            dealId: ctx.openId,
            name: `${d.account} - ${d.deal}`,
            accountId: d.accountId,
          }
        : null;
    }
    if (ctx.path.startsWith("/accounts")) {
      const overview = toolByName("account_overview");
      const out = overview ? await overview.run(user, { accountId: ctx.openId }, new Date()) : null;
      const d = out?.data as { account?: string } | undefined;
      return d?.account ? { type: "account", accountId: ctx.openId, name: d.account } : null;
    }
    if (ctx.path.startsWith("/contracts")) {
      const c = await db.contract.findFirst({ where: { id: ctx.openId }, select: { title: true } });
      return c ? { type: "contract", contractId: ctx.openId, name: c.title } : null;
    }
  } catch {
    // Not visible to this user, or gone: Brutus is told nothing about it.
  }
  return null;
}

/** Links for the reply: the records the reply names, else the first few the tools returned. */
function linksFor(text: string, links: AnswerLink[]): AnswerLink[] {
  const unique = [...new Map(links.map((l) => [l.href, l])).values()];
  const lower = text.toLowerCase();
  const named = unique.filter((l) => l.label.length > 2 && lower.includes(l.label.toLowerCase()));
  return (named.length ? named : unique).slice(0, 4);
}

const fromRules = (a: ChatAnswer): AgentReply => ({
  text: a.text,
  links: a.links,
  followUps: a.followUps,
  activity: [],
  proposal: null,
  source: "rules",
});

/**
 * One turn of the copilot. Returns a reply (maybe with a proposal to confirm). Never throws:
 * without Brutus, or when it fails, the rule-based assistant answers instead.
 */
export async function runAgentTurn(
  user: SessionUser,
  raw: AgentInput,
  deps: AgentDeps = defaultAgentDeps(),
): Promise<AgentReply> {
  const input = agentInputSchema.parse(raw);
  const ctx: PageContext = { path: input.path, openId: input.openId };
  const rules = async (why: string): Promise<AgentReply> => {
    deps.warn(`[agent] ${why}; answering from the rules`);
    try {
      return fromRules(await deps.rules(user, input.message, ctx));
    } catch {
      return {
        text: "I could not reach your records just now. Try again in a moment.",
        links: [],
        followUps: [],
        activity: [],
        proposal: null,
        source: "rules",
      };
    }
  };

  // A product question never reaches the tool loop: its answer may only say what the
  // organisation's sheets, prices and cards say.
  const known = deps.knowledge
    ? await deps.knowledge(user, input.message, ctx).catch(() => null)
    : null;
  if (known) return fromRules(known);

  const { url, apiKey } = deps.env;
  if (!apiKey) return rules("BRUTUS_API_KEY is not set");
  if (!url) return rules("BRUTUS_API_URL is not set");

  const started = deps.now();
  const budget = deps.turnBudgetMs ?? TURN_BUDGET_MS;
  const tools = catalogFor(user);
  const steps: ToolStep[] = [];
  const links: AnswerLink[] = [];
  const activity: string[] = [];
  let feedback: string | undefined;
  let retried = false;

  const catalogue = await tenantDb(user.organisationId)
    .product.findMany({ select: { code: true, name: true } })
    .catch(() => []);
  // E20-09: what kind of organisation this is and what it calls things.
  const industry = await getIndustryView(user.organisationId);
  const context = {
    user: `${user.name} (${user.role})`,
    organisation: vocabularyPromptLine(industry.vocabulary),
    page: input.path,
    openRecord: await openRecord(user, ctx),
  };
  const history = input.history.slice(-MAX_HISTORY).map((h) => ({
    role: h.role,
    content: h.content.slice(0, 1200),
  }));

  const template = (why: string): AgentReply => {
    deps.warn(`[agent] ${why}; answering from the tool results`);
    return {
      text: templateAnswer(steps),
      links: linksFor("", links),
      followUps: [],
      activity,
      proposal: null,
      source: "template",
    };
  };
  const stop = (why: string) =>
    steps.some((s) => s.ok) ? Promise.resolve(template(why)) : rules(why);

  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const left = budget - (deps.now() - started);
    if (left <= 1000) return stop("the turn ran out of time");
    const timeoutMs = Math.min(deps.callTimeoutMs ?? CALL_TIMEOUT_MS, left);
    const lastRound = round >= MAX_ROUNDS - 1 || steps.length >= MAX_STEPS;

    let body: unknown;
    try {
      const res = await withTimeout(
        deps.transport({
          url: `${url.replace(/\/+$/, "")}/brutus/v1/tasks`,
          apiKey,
          timeoutMs,
          body: {
            productId: BRUTUS_PRODUCT_ID,
            taskType: BRUTUS_AGENT_TASK,
            tenantId: user.organisationId,
            payload: {
              message: input.message,
              history,
              context,
              tools,
              steps,
              maxSteps: MAX_STEPS,
              forceReply: lastRound,
              ...(feedback ? { feedback } : {}),
            },
          },
        }),
        timeoutMs,
      );
      if (res.status < 200 || res.status >= 300) return stop(`Brutus answered ${res.status}`);
      body = res.body;
    } catch (err) {
      return stop(err instanceof Error ? err.message : String(err));
    }

    const decision = readDecision(body, tools);
    if (!decision) return stop("Brutus sent a decision that could not be read");

    if (decision.type === "tool_calls") {
      if (lastRound) return stop("Brutus asked for tools after the last round");
      for (const call of decision.calls.slice(0, MAX_STEPS - steps.length)) {
        const def = toolByName(call.tool);
        if (!def || def.kind !== "read" || !def.allowed(user)) {
          steps.push({ ...call, ok: false, error: "That tool is not available to this user." });
          continue;
        }
        activity.push(def.activity);
        try {
          const out = await def.run(user, call.args, new Date(deps.now()));
          steps.push({
            ...call,
            ok: true,
            result: { summary: out.summary, ...(isObject(out.data) ? out.data : {}) },
          });
          links.push(...(out.links ?? []));
        } catch (err) {
          steps.push({ ...call, ok: false, error: errorText(err) });
        }
      }
      continue;
    }

    if (decision.type === "propose") {
      const def = toolByName(decision.call.tool);
      if (!def || def.kind !== "write" || !def.allowed(user) || !def.describe) {
        steps.push({
          ...decision.call,
          ok: false,
          error: "That change is not available to this user.",
        });
        continue;
      }
      let summary: string;
      try {
        summary = await def.describe(user, decision.call.args);
      } catch (err) {
        // Not theirs to change, or something is missing: Brutus tells the user on the next round.
        steps.push({ ...decision.call, ok: false, error: errorText(err) });
        continue;
      }
      const token = signProposal(
        {
          tool: def.name,
          args: decision.call.args,
          userId: user.id,
          organisationId: user.organisationId,
        },
        deps.secret,
        deps.now(),
        deps.nonce(),
      );
      return {
        text: "Here is the change. Confirm it and I will make it.",
        links: linksFor(summary, links),
        followUps: [],
        activity,
        proposal: {
          tool: def.name,
          summary,
          token,
          formHref: formHrefFor(def.name, decision.call.args),
        },
        source: "brutus",
      };
    }

    const checked = checkAgentReply(decision.reply, {
      steps,
      message: input.message,
      catalogue,
    });
    if (checked.ok) {
      return {
        text: checked.text,
        links: linksFor(checked.text, links),
        followUps: decision.suggestions,
        activity,
        proposal: null,
        source: "brutus",
      };
    }
    if (retried) return stop(`reply rejected twice (${checked.reason})`);
    retried = true;
    feedback = `Your reply was rejected: ${checked.reason}. Every number and product must appear in the tool results of this turn.`;
    deps.warn(`[agent] reply rejected (${checked.reason}); asking Brutus once more`);
  }
  return stop("Brutus did not finish within the rounds");
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

// ---------- Confirm ----------

/** Proposal nonces already confirmed, so one card runs once. Kept until they would expire. */
const used = new Map<string, number>();

export type ConfirmOutcome =
  { ok: true; result: ConfirmResult; revalidate: string[] } | { ok: false; message: string };

/**
 * Runs a write the user confirmed: the signed call exactly as the card showed it, as this user,
 * through the tool's mutation (role check, zod parse, audit). Refuses a token that is forged,
 * someone else's, expired or already used.
 */
export async function confirmWrite(
  user: SessionUser,
  token: string,
  deps: Pick<AgentDeps, "secret" | "now"> = defaultAgentDeps(),
): Promise<ConfirmOutcome> {
  const now = deps.now();
  for (const [nonce, exp] of used) if (exp < now) used.delete(nonce);
  const verified = verifyProposal(token, deps.secret, user, now);
  if (!verified.ok) {
    const message =
      verified.reason === "expired"
        ? "That change waited too long. Ask me again."
        : "That change can't be made from here.";
    return { ok: false, message };
  }
  const { claims } = verified;
  if (used.has(claims.nonce)) return { ok: false, message: "That change was already made." };
  const def: ToolDef | undefined = toolByName(claims.tool);
  if (!def || def.kind !== "write" || !def.allowed(user)) {
    return { ok: false, message: "You can't make that change." };
  }
  used.set(claims.nonce, claims.exp);
  try {
    const out = await def.run(user, claims.args, new Date(now));
    return {
      ok: true,
      result: { text: out.summary, links: out.links ?? [], followUps: [] },
      revalidate: def.revalidate ?? [],
    };
  } catch (err) {
    // A failed write can be tried again from a new proposal.
    used.delete(claims.nonce);
    return { ok: false, message: errorText(err) };
  }
}
