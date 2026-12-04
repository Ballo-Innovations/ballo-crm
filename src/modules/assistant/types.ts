// assistant module - Brutus chat in the copilot island (E5-08).
//
// Brutus answers a question from the user's own records: the rules pick what was asked and the
// facts come from the same queries the screens use, so a reply never shows a number or a record
// the user could not open themselves (ADR-002: scores and figures come from rules, not a model).

import type { TermKey } from "@/modules/glossary/terms";
import { z } from "zod";

/** What the user is looking at when they ask: the page and the record open in its drawer. */
export type PageContext = {
  /** The pathname, for example "/pipeline". */
  path: string;
  /** The `?open=` id: the deal on /pipeline, the account on /accounts. */
  openId: string | null;
};

/** What a question is about. */
export type Intent =
  | { kind: "greeting" }
  | { kind: "help" }
  | { kind: "smalltalk"; topic: SmallTalk }
  | { kind: "unknown" }
  | { kind: "focus" }
  | { kind: "score" }
  | { kind: "stages" }
  /** `soft`: only a loose phrase ("how is ..."), so it counts only if a record is named or open. */
  | { kind: "account"; soft: boolean }
  | { kind: "renewals" }
  /** Who to contact today and which campaigns to run. */
  | { kind: "contact" }
  | { kind: "define"; term: TermKey };

export type SmallTalk = "howareyou" | "thanks" | "who" | "ack" | "bye";

/** A record the reply points to; the island shows it as a link. */
export type AnswerLink = { label: string; detail: string; href: string };

export type ChatAnswer = {
  text: string;
  links: AnswerLink[];
  /** Questions to offer next, as tappable chips. */
  followUps: string[];
};

export const MAX_QUESTION = 500;

export const askInputSchema = z.object({
  question: z.string().trim().min(1, "Type a question.").max(MAX_QUESTION),
  path: z.string().max(200).default("/"),
  openId: z.string().max(64).nullable().default(null),
});

export type AskInput = z.input<typeof askInputSchema>;
