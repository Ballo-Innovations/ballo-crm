// agent module - Brutus as a copilot that acts through tools (E5-09, ADR-006).
//
// Brutus (the crm-agent-turn task) decides; BalloCRM runs every tool as the signed-in user,
// through the same role checks, row filters, zod parsing and audit as the screens. Reads run at
// once. A write is only proposed: the island shows a confirm card and it runs when the user taps
// Confirm. Figures in a reply must appear in that turn's tool results.

import { z } from "zod";

import type { AnswerLink } from "@/modules/assistant/types";

export type ToolKind = "read" | "write";
export type ParamType = "string" | "number" | "integer" | "boolean" | "string[]";

export type ParamSpec = {
  type: ParamType;
  description: string;
  required?: boolean;
  enum?: readonly string[];
};

/** What Brutus is told about a tool: the wire format of `tools` in crm-agent-turn. */
export type ToolSpec = {
  name: string;
  kind: ToolKind;
  description: string;
  parameters: Record<string, ParamSpec>;
};

export type ArgValue = string | number | boolean | string[];
export type ToolArgs = Record<string, ArgValue | undefined>;

export type ToolCall = { tool: string; args: ToolArgs };

/** A tool already run in this turn, as Brutus is sent it. */
export type ToolStep = {
  tool: string;
  args: ToolArgs;
  ok: boolean;
  result?: unknown;
  error?: string;
};

/** One decision from Brutus. */
export type Decision =
  | { type: "tool_calls"; calls: ToolCall[]; progress?: string }
  | { type: "propose"; call: ToolCall; preface?: string }
  | { type: "reply"; reply: string; suggestions: string[] };

/** A write waiting for the user: what will change, and the signed call that does it. */
export type Proposal = {
  tool: string;
  /** "Move Kitwe Smelting Works - CLOUD expansion to Negotiate?" */
  summary: string;
  /** Signed, bound to the user and organisation, valid for ten minutes, single use. */
  token: string;
  /** For a new deal or lead: the normal form, filled with these values (E5-13). */
  formHref?: string | null;
};

/** Where an answer came from: Brutus, the rule-based assistant, or the template over the tools. */
export type AgentSource = "brutus" | "rules" | "template";

export type AgentReply = {
  text: string;
  links: AnswerLink[];
  followUps: string[];
  /** What Brutus looked up on the way, shown briefly in the island ("Looked up your pipeline"). */
  activity: string[];
  proposal: Proposal | null;
  source: AgentSource;
};

export type ConfirmResult = {
  text: string;
  links: AnswerLink[];
  followUps: string[];
};

export const MAX_MESSAGE = 1000;
export const MAX_HISTORY = 12;

export const agentInputSchema = z.object({
  message: z.string().trim().min(1, "Type a question.").max(MAX_MESSAGE),
  path: z.string().max(200).default("/"),
  openId: z.string().max(64).nullable().default(null),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      }),
    )
    .max(40)
    .default([]),
});
export type AgentInput = z.input<typeof agentInputSchema>;

export const confirmInputSchema = z.object({
  token: z.string().min(10).max(8000),
});
