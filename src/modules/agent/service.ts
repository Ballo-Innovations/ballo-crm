// agent module - pure logic: reading Brutus's decision, checking a reply's figures against the
// tool results, the template answer, and signing proposals. No DB access, no I/O.
// Unit tests: `service.test.ts`.

import { createHmac, timingSafeEqual } from "node:crypto";

import { checkFacts } from "@/modules/intelligence/narrative/service";

import type {
  ArgValue,
  Decision,
  ParamSpec,
  ToolArgs,
  ToolCall,
  ToolSpec,
  ToolStep,
} from "./types";

/** Tool rounds in one turn before Brutus is told to reply with what it has. */
export const MAX_ROUNDS = 5;
/** Tool calls in one turn, across rounds. */
export const MAX_STEPS = 10;
/** The whole turn, every Brutus call and tool included. */
export const TURN_BUDGET_MS = 40_000;
/** One Brutus call. */
export const CALL_TIMEOUT_MS = 20_000;
/** How long a proposal can wait for Confirm. */
export const PROPOSAL_TTL_MS = 10 * 60_000;

const MAX_REPLY_CHARS = 1500;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Coerces raw arguments to the tool's parameters. Unknown keys are dropped; a missing required
 * one, a wrong type or a value outside the enum is an error, so nothing half-understood runs.
 */
export function coerceArgs(
  spec: Pick<ToolSpec, "name" | "parameters">,
  raw: unknown,
): { ok: true; args: ToolArgs } | { ok: false; error: string } {
  const input = isRecord(raw) ? raw : {};
  const args: ToolArgs = {};
  for (const [key, param] of Object.entries(spec.parameters)) {
    const value = input[key];
    if (value === undefined || value === null || value === "") {
      if (param.required) return { ok: false, error: `${spec.name} needs ${key}` };
      continue;
    }
    const coerced = coerce(value, param);
    if (coerced === undefined) {
      const allowed = param.enum ? ` (one of ${param.enum.join(", ")})` : "";
      return { ok: false, error: `${spec.name}: ${key} must be ${param.type}${allowed}` };
    }
    args[key] = coerced;
  }
  return { ok: true, args };
}

function coerce(value: unknown, param: ParamSpec): ArgValue | undefined {
  switch (param.type) {
    case "number":
    case "integer": {
      const n =
        typeof value === "number"
          ? value
          : typeof value === "string"
            ? Number(value.replace(/[,\s]/g, "").replace(/^K/i, ""))
            : NaN;
      if (!Number.isFinite(n)) return undefined;
      return param.type === "integer" ? Math.trunc(n) : n;
    }
    case "boolean":
      if (typeof value === "boolean") return value;
      if (value === "true") return true;
      if (value === "false") return false;
      return undefined;
    case "string[]": {
      const list = Array.isArray(value) ? value : [value];
      const out = list
        .filter((v) => typeof v === "string" || typeof v === "number")
        .map((v) => String(v).trim().slice(0, 200))
        .filter(Boolean);
      return out.length ? out.slice(0, 20) : undefined;
    }
    case "string": {
      if (typeof value !== "string" && typeof value !== "number") return undefined;
      const s = String(value).trim().slice(0, 4000);
      if (!param.enum) return s;
      return param.enum.find((e) => e.toLowerCase() === s.toLowerCase());
    }
  }
}

/**
 * Reads Brutus's answer body (`{ success, data }`) as a decision against the catalog. Null when
 * it cannot be read, names a tool not offered, or proposes a write with bad arguments: the loop
 * treats that as a Brutus failure.
 */
export function readDecision(body: unknown, tools: readonly ToolSpec[]): Decision | null {
  if (!isRecord(body) || body.success !== true || !isRecord(body.data)) return null;
  const d = body.data;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const call = (raw: unknown): ToolCall | null => {
    if (!isRecord(raw) || typeof raw.tool !== "string") return null;
    const spec = byName.get(raw.tool);
    if (!spec) return null;
    const args = coerceArgs(spec, raw.args);
    return args.ok ? { tool: spec.name, args: args.args } : null;
  };
  if (d.type === "reply" && typeof d.reply === "string" && d.reply.trim()) {
    const suggestions = Array.isArray(d.suggestions)
      ? d.suggestions
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim().slice(0, 80))
          .slice(0, 3)
      : [];
    return { type: "reply", reply: d.reply.trim(), suggestions };
  }
  if (d.type === "propose") {
    const c = call(d.call);
    if (!c || byName.get(c.tool)?.kind !== "write") return null;
    return typeof d.preface === "string" && d.preface.trim()
      ? { type: "propose", call: c, preface: d.preface.trim() }
      : { type: "propose", call: c };
  }
  if (d.type === "tool_calls" && Array.isArray(d.calls) && d.calls.length > 0) {
    const calls: ToolCall[] = [];
    for (const raw of d.calls) {
      const c = call(raw);
      // A read with bad arguments still runs as a failed step, so Brutus sees why.
      if (c && byName.get(c.tool)?.kind === "read") calls.push(c);
      else if (
        isRecord(raw) &&
        typeof raw.tool === "string" &&
        byName.get(raw.tool)?.kind === "read"
      ) {
        calls.push({ tool: raw.tool, args: {} });
      } else return null;
    }
    const progress = typeof d.progress === "string" ? d.progress.trim().slice(0, 80) : "";
    return progress ? { type: "tool_calls", calls, progress } : { type: "tool_calls", calls };
  }
  return null;
}

export type ReplyCheck = { ok: true; text: string } | { ok: false; reason: string };

const LONG_DASH = /\s*[–—]\s*/g;
const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

/** Day, month and year of every ISO date, so "12 March 2027" passes against "2027-03-12". */
function dateParts(text: string): number[] {
  return [...text.matchAll(ISO_DATE)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
}

/**
 * ADR-006: every number and product in a final reply must appear in this turn's tool results
 * (the user's own message counts too: repeating "50,000" back to them invents nothing). Reuses
 * the narrative checker (`checkFacts`), with an agent's room: up to 1,500 characters. Returns
 * the reply with long dashes swapped for commas and its line breaks kept.
 */
export function checkAgentReply(
  reply: string,
  facts: {
    steps: readonly ToolStep[];
    message: string;
    catalogue: readonly { code: string; name: string }[];
  },
): ReplyCheck {
  const text = reply.replace(LONG_DASH, ", ").trim();
  if (!text) return { ok: false, reason: "empty" };
  if (text.length > MAX_REPLY_CHARS) return { ok: false, reason: "too long" };
  const results = facts.steps.filter((s) => s.ok).map((s) => JSON.stringify(s.result ?? null));
  const texts = [...results, facts.message];
  // The narrative checker wants a finished last sentence; a list item may not end with a stop.
  const probe = /[.!?]$/.test(text) ? text : `${text}.`;
  const checked = checkFacts(probe, {
    texts,
    numbers: texts.flatMap(dateParts),
    ownProducts: [],
    catalogue: facts.catalogue,
    limits: { maxChars: MAX_REPLY_CHARS + 1, maxSentences: 40 },
  });
  if (!checked.ok) return { ok: false, reason: checked.reason };
  return { ok: true, text };
}

/**
 * The answer when Brutus's reply cannot be trusted or Brutus stopped mid-turn: each successful
 * tool's own summary line, which the tool wrote from the rules' output.
 */
export function templateAnswer(steps: readonly ToolStep[]): string {
  const lines = steps
    .filter((s) => s.ok && isRecord(s.result) && typeof s.result.summary === "string")
    .map((s) => (s.result as { summary: string }).summary.trim())
    .filter(Boolean);
  const unique = [...new Set(lines)];
  if (unique.length === 0) {
    return "I could not put that together just now. Try asking in a different way, or open the page for it.";
  }
  return unique.join("\n\n");
}

// ---------- Proposals ----------

type ProposalClaims = {
  tool: string;
  args: ToolArgs;
  userId: string;
  organisationId: string;
  exp: number;
  nonce: string;
};

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const sign = (body: string, secret: string) =>
  createHmac("sha256", secret).update(body).digest("base64url");

/** Signs a proposed write so Confirm runs exactly what the card showed, for this user only. */
export function signProposal(
  claims: Omit<ProposalClaims, "exp" | "nonce">,
  secret: string,
  now: number,
  nonce: string,
): string {
  const body = b64(JSON.stringify({ ...claims, exp: now + PROPOSAL_TTL_MS, nonce }));
  return `${body}.${sign(body, secret)}`;
}

export type VerifiedProposal =
  { ok: true; claims: ProposalClaims } | { ok: false; reason: "invalid" | "expired" | "not yours" };

export function verifyProposal(
  token: string,
  secret: string,
  user: { id: string; organisationId: string },
  now: number,
): VerifiedProposal {
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined) return { ok: false, reason: "invalid" };
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) {
    return { ok: false, reason: "invalid" };
  }
  let claims: ProposalClaims;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ProposalClaims;
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (claims.userId !== user.id || claims.organisationId !== user.organisationId) {
    return { ok: false, reason: "not yours" };
  }
  if (typeof claims.exp !== "number" || claims.exp < now) return { ok: false, reason: "expired" };
  return { ok: true, claims };
}
