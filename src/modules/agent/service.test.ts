import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  PROPOSAL_TTL_MS,
  checkAgentReply,
  coerceArgs,
  readDecision,
  signProposal,
  templateAnswer,
  verifyProposal,
} from "./service";
import type { ToolSpec, ToolStep } from "./types";

// E5-09 / ADR-006: Brutus decides, BalloCRM runs reads, the user confirms writes, and figures
// in a reply come only from the turn's tool results.

const TOOLS: ToolSpec[] = [
  { name: "focus_list", kind: "read", description: "Focus", parameters: {} },
  {
    name: "search_records",
    kind: "read",
    description: "Search",
    parameters: { query: { type: "string", description: "q", required: true } },
  },
  {
    name: "move_deal",
    kind: "write",
    description: "Move",
    parameters: {
      dealId: { type: "string", description: "id", required: true },
      stage: { type: "string", description: "s", required: true, enum: ["QUALIFY", "NEGOTIATE"] },
    },
  },
  {
    name: "create_deal",
    kind: "write",
    description: "New",
    parameters: {
      amount: { type: "number", description: "a", required: true },
      products: { type: "string[]", description: "p" },
      won: { type: "boolean", description: "w" },
      sites: { type: "integer", description: "n" },
    },
  },
];
const ok = (data: unknown) => ({ success: true, data });

describe("coerceArgs", () => {
  const spec = TOOLS[3]!;
  it("reads kwacha amounts, lists, flags and whole numbers, dropping unknown keys", () => {
    expect(
      coerceArgs(spec, {
        amount: "K 250,000",
        products: "CLOUD",
        won: "true",
        sites: "3.7",
        junk: 1,
      }),
    ).toEqual({ ok: true, args: { amount: 250000, products: ["CLOUD"], won: true, sites: 3 } });
    expect(coerceArgs(spec, { amount: 5, won: false, products: ["A", "", 7] })).toEqual({
      ok: true,
      args: { amount: 5, won: false, products: ["A", "7"] },
    });
  });
  it("fails a missing required value, a bad number, flag or list, and treats non-objects as empty", () => {
    expect(coerceArgs(spec, {})).toEqual({ ok: false, error: "create_deal needs amount" });
    expect(coerceArgs(spec, null).ok).toBe(false);
    expect(coerceArgs(spec, { amount: "lots" }).ok).toBe(false);
    expect(coerceArgs(spec, { amount: 1, won: "maybe" }).ok).toBe(false);
    expect(coerceArgs(spec, { amount: 1, products: [{}] }).ok).toBe(false);
    expect(coerceArgs(spec, { amount: {} }).ok).toBe(false);
  });
  it("matches enums case-insensitively and refuses others", () => {
    const move = TOOLS[2]!;
    expect(coerceArgs(move, { dealId: "d1", stage: "negotiate" })).toEqual({
      ok: true,
      args: { dealId: "d1", stage: "NEGOTIATE" },
    });
    const bad = coerceArgs(move, { dealId: "d1", stage: "WON" });
    expect(bad).toEqual({
      ok: false,
      error: "move_deal: stage must be string (one of QUALIFY, NEGOTIATE)",
    });
    expect(coerceArgs(move, { dealId: { x: 1 }, stage: "QUALIFY" }).ok).toBe(false);
  });
});

describe("readDecision", () => {
  it("reads a reply, trimming and capping suggestions", () => {
    expect(
      readDecision(
        ok({ type: "reply", reply: " Hi. ", suggestions: ["a", " ", 3, "b", "c", "d"] }),
        TOOLS,
      ),
    ).toEqual({ type: "reply", reply: "Hi.", suggestions: ["a", "b", "c"] });
    expect(readDecision(ok({ type: "reply", reply: "Hi." }), TOOLS)).toEqual({
      type: "reply",
      reply: "Hi.",
      suggestions: [],
    });
  });

  it("reads read calls with progress; a read with bad arguments still runs, as a failing step", () => {
    expect(
      readDecision(
        ok({
          type: "tool_calls",
          calls: [{ tool: "focus_list" }, { tool: "search_records", args: {} }],
          progress: " Looking ",
        }),
        TOOLS,
      ),
    ).toEqual({
      type: "tool_calls",
      calls: [
        { tool: "focus_list", args: {} },
        { tool: "search_records", args: {} },
      ],
      progress: "Looking",
    });
    expect(
      readDecision(ok({ type: "tool_calls", calls: [{ tool: "focus_list", args: {} }] }), TOOLS),
    ).toEqual({
      type: "tool_calls",
      calls: [{ tool: "focus_list", args: {} }],
    });
  });

  it("refuses a write among the reads, an unknown tool, and an empty call list", () => {
    expect(
      readDecision(
        ok({
          type: "tool_calls",
          calls: [{ tool: "move_deal", args: { dealId: "d", stage: "QUALIFY" } }],
        }),
        TOOLS,
      ),
    ).toBeNull();
    expect(readDecision(ok({ type: "tool_calls", calls: [{ tool: "rm_rf" }] }), TOOLS)).toBeNull();
    expect(readDecision(ok({ type: "tool_calls", calls: [] }), TOOLS)).toBeNull();
  });

  it("reads a proposal only for a write with valid arguments", () => {
    expect(
      readDecision(
        ok({
          type: "propose",
          call: { tool: "move_deal", args: { dealId: "d1", stage: "negotiate" } },
          preface: " Shall I? ",
        }),
        TOOLS,
      ),
    ).toEqual({
      type: "propose",
      call: { tool: "move_deal", args: { dealId: "d1", stage: "NEGOTIATE" } },
      preface: "Shall I?",
    });
    expect(
      readDecision(
        ok({
          type: "propose",
          call: { tool: "move_deal", args: { dealId: "d1", stage: "QUALIFY" } },
        }),
        TOOLS,
      ),
    ).toEqual({
      type: "propose",
      call: { tool: "move_deal", args: { dealId: "d1", stage: "QUALIFY" } },
    });
    expect(
      readDecision(
        ok({ type: "propose", call: { tool: "move_deal", args: { dealId: "d1" } } }),
        TOOLS,
      ),
    ).toBeNull();
    expect(
      readDecision(ok({ type: "propose", call: { tool: "focus_list", args: {} } }), TOOLS),
    ).toBeNull();
    expect(readDecision(ok({ type: "propose", call: "move_deal" }), TOOLS)).toBeNull();
  });

  it("refuses anything that is not a successful decision", () => {
    expect(readDecision(null, TOOLS)).toBeNull();
    expect(readDecision({ success: false, data: { type: "reply", reply: "x" } }, TOOLS)).toBeNull();
    expect(readDecision(ok([]), TOOLS)).toBeNull();
    expect(readDecision(ok({ type: "reply", reply: "  " }), TOOLS)).toBeNull();
    expect(readDecision(ok({ type: "dance" }), TOOLS)).toBeNull();
  });
});

describe("checkAgentReply", () => {
  const steps: ToolStep[] = [
    {
      tool: "pipeline_summary",
      args: {},
      ok: true,
      result: {
        summary: "3 open deals",
        stages: [{ stage: "Negotiate", deals: 3, value: "K 4.2M" }],
        closeDate: "2027-03-12",
        product: "CLOUD",
      },
    },
    { tool: "explain_score", args: {}, ok: false, error: "Score 99 is private" },
  ];
  const catalogue = [
    { code: "CLOUD", name: "Cloud Hosting" },
    { code: "SOC", name: "Managed Security (SOC)" },
  ];
  const check = (reply: string, message = "How is my pipeline?") =>
    checkAgentReply(reply, { steps, message, catalogue });

  it("passes figures from the tool results, dates written out, and lists without a full stop", () => {
    expect(check("You have 3 deals in Negotiate worth K 4.2M, closing 12 March 2027.")).toEqual({
      ok: true,
      text: "You have 3 deals in Negotiate worth K 4.2M, closing 12 March 2027.",
    });
    expect(check("Top deals:\n- Negotiate: 3\n- CLOUD")).toEqual({
      ok: true,
      text: "Top deals:\n- Negotiate: 3\n- CLOUD",
    });
  });

  it("allows the user's own numbers and swaps long dashes for commas", () => {
    expect(check("Noted — 50,000 it is.", "Make it 50,000")).toEqual({
      ok: true,
      text: "Noted, 50,000 it is.",
    });
  });

  it("rejects a number or product the results do not have, a failed step's number, and empties", () => {
    expect(check("You have 5 deals.")).toEqual({ ok: false, reason: "number not in the facts" });
    expect(check("One scored 99.")).toEqual({ ok: false, reason: "number not in the facts" });
    expect(check("Offer them Managed Security.")).toEqual({
      ok: false,
      reason: "product not in the facts",
    });
    expect(check("   ")).toEqual({ ok: false, reason: "empty" });
    expect(check("x".repeat(1600))).toEqual({ ok: false, reason: "too long" });
  });
});

describe("templateAnswer", () => {
  it("joins each successful tool's summary once", () => {
    const steps: ToolStep[] = [
      { tool: "a", args: {}, ok: true, result: { summary: "Line one." } },
      { tool: "b", args: {}, ok: true, result: { summary: "Line one." } },
      { tool: "c", args: {}, ok: false, error: "no" },
      { tool: "d", args: {}, ok: true, result: { summary: "Line two." } },
      { tool: "e", args: {}, ok: true, result: "plain" },
    ];
    expect(templateAnswer(steps)).toBe("Line one.\n\nLine two.");
  });
  it("says so when there is nothing to show", () => {
    expect(templateAnswer([])).toMatch(/could not put that together/);
  });
});

describe("proposals", () => {
  const user = { id: "u1", organisationId: "o1" };
  const secret = "s".repeat(32);
  const claims = {
    tool: "move_deal",
    args: { dealId: "d1", stage: "NEGOTIATE" },
    userId: "u1",
    organisationId: "o1",
  };
  const token = signProposal(claims, secret, 1000, "n1");

  it("round-trips for the same user inside ten minutes", () => {
    const v = verifyProposal(token, secret, user, 1000 + PROPOSAL_TTL_MS - 1);
    expect(v).toEqual({
      ok: true,
      claims: { ...claims, exp: 1000 + PROPOSAL_TTL_MS, nonce: "n1" },
    });
  });

  it("refuses another user, another organisation, a late confirm and tampering", () => {
    expect(verifyProposal(token, secret, { id: "u2", organisationId: "o1" }, 1000)).toEqual({
      ok: false,
      reason: "not yours",
    });
    expect(verifyProposal(token, secret, { id: "u1", organisationId: "o2" }, 1000)).toEqual({
      ok: false,
      reason: "not yours",
    });
    expect(verifyProposal(token, secret, user, 1000 + PROPOSAL_TTL_MS + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
    const [body] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        ...claims,
        args: { dealId: "d9", stage: "QUALIFY" },
        exp: 9e15,
        nonce: "n1",
      }),
    ).toString("base64url");
    expect(verifyProposal(`${forged}.${token.split(".")[1]}`, secret, user, 1000)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifyProposal(token, "t".repeat(32), user, 1000)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifyProposal(`${body}`, secret, user, 1000)).toEqual({ ok: false, reason: "invalid" });
    expect(verifyProposal(`${token}.x`, secret, user, 1000)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifyProposal(`${body}.short`, secret, user, 1000)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("refuses a signed body that is not JSON", () => {
    const body = Buffer.from("not json").toString("base64url");
    const mac = createHmac("sha256", secret).update(body).digest("base64url");
    expect(verifyProposal(`${body}.${mac}`, secret, user, 0)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});
