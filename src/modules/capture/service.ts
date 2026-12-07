// capture module - the rules (E21-09). Reads what Brutus drafted from a call or meeting into a
// checked draft, or, with no Brutus, drafts one from the words alone. Nothing is saved here:
// the person confirms the draft first.

import type { EngagementType } from "@prisma/client";

export const CAPTURE_TYPES = [
  "CALL",
  "MEETING",
  "DEMO",
  "NOTE",
] as const satisfies readonly EngagementType[];
export type CaptureType = (typeof CAPTURE_TYPES)[number];

export const MAX_TRANSCRIPT = 20_000;
export const MAX_SUMMARY = 600;
export const MAX_CAPTURE_TASKS = 5;

export type CaptureTask = { title: string; dueInDays: number };
export type CaptureDraft = {
  type: CaptureType;
  title: string;
  summary: string;
  tasks: CaptureTask[];
  /** A deal's suggested next stage key, only ever one of its open stages. */
  stage: string | null;
};

/** What the draft may name: the deal's open stages (empty for an account). */
export type CaptureContext = {
  stages: { key: string; name: string }[];
  currentStage: string | null;
};

const clean = (s: unknown, max: number) =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "";

/** The first JSON object in a reply, ignoring words or a code fence around it. */
function firstJson(reply: string): unknown {
  const a = reply.indexOf("{");
  const b = reply.lastIndexOf("}");
  if (a < 0 || b <= a) return undefined;
  try {
    return JSON.parse(reply.slice(a, b + 1));
  } catch {
    return undefined;
  }
}

/**
 * Brutus's reply as a draft, or null when it is not one. A stage it names must be an open stage
 * of this organisation other than the current one, by key or name; anything else is dropped.
 */
export function acceptCaptureReply(reply: string, ctx: CaptureContext): CaptureDraft | null {
  const json = firstJson(reply);
  if (!json || typeof json !== "object") return null;
  const r = json as Record<string, unknown>;
  const summary = clean(r.summary, MAX_SUMMARY);
  if (summary.length < 10) return null;
  const type = CAPTURE_TYPES.includes(r.type as CaptureType) ? (r.type as CaptureType) : "CALL";
  const tasks: CaptureTask[] = [];
  for (const t of Array.isArray(r.tasks) ? r.tasks : []) {
    const row = (t ?? {}) as Record<string, unknown>;
    const title = clean(row.title, 140);
    if (!title) continue;
    const days = Number(row.dueInDays);
    tasks.push({ title, dueInDays: Number.isInteger(days) && days >= 0 && days <= 60 ? days : 1 });
    if (tasks.length === MAX_CAPTURE_TASKS) break;
  }
  const wanted = clean(r.stage, 60).toLowerCase();
  const stage =
    ctx.stages.find(
      (s) => wanted && (s.key.toLowerCase() === wanted || s.name.toLowerCase() === wanted),
    )?.key ?? null;
  return {
    type,
    title: clean(r.title, 120) || defaultTitle(type),
    summary,
    tasks,
    stage: stage && stage !== ctx.currentStage ? stage : null,
  };
}

const defaultTitle = (type: CaptureType) =>
  ({ CALL: "Call", MEETING: "Meeting", DEMO: "Demo", NOTE: "Note" })[type];

const FOLLOW_UP =
  /\b(i|we)('ll| will| need to| have to| should)\b|\b(follow up|send|call back|share|email|book|schedule)\b/i;

/**
 * The draft without Brutus: the first two sentences as the summary, each sentence promising
 * something as a task for tomorrow, the kind of conversation from its words, no stage.
 */
export function ruleCapture(text: string): CaptureDraft {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const type: CaptureType = /\b(met|meeting|visit(ed)?|in person)\b/i.test(text)
    ? "MEETING"
    : /\b(demo|showed them)\b/i.test(text)
      ? "DEMO"
      : /\b(call(ed)?|phone|rang)\b/i.test(text)
        ? "CALL"
        : "NOTE";
  return {
    type,
    title: defaultTitle(type),
    summary: clean(sentences.slice(0, 2).join(" "), MAX_SUMMARY),
    tasks: sentences
      .filter((s) => FOLLOW_UP.test(s))
      .slice(0, MAX_CAPTURE_TASKS)
      .map((s) => ({ title: clean(s.replace(/[.!?]+$/, ""), 140), dueInDays: 1 })),
    stage: null,
  };
}

export function capturePrompt(text: string, ctx: CaptureContext, about: string): string {
  return [
    `Read this account of a call or meeting with ${about} and draft what to record in the CRM.`,
    "Reply with JSON only, in exactly this shape:",
    '{"type":"CALL|MEETING|DEMO|NOTE","title":"a few words","summary":"two or three sentences","tasks":[{"title":"...","dueInDays":1}],"stage":null}',
    "Tasks are only what someone promised to do next. Use only what the text says.",
    ctx.stages.length
      ? `Set "stage" only if the text clearly shows the deal moved on, to one of: ${ctx.stages.map((s) => s.name).join(", ")}. Otherwise null.`
      : 'Leave "stage" null.',
    "",
    "The account:",
    text.slice(0, MAX_TRANSCRIPT),
  ].join("\n");
}
