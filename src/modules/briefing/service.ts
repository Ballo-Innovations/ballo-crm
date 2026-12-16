// briefing module - the daily briefing (E21-05). Pure: what changed since yesterday, which items
// a person put aside, and the facts Brutus words. Every number and name in the briefing comes
// from these rules; Brutus only words them, and a reply that adds anything falls back.

import { pronounHint, pronounsAllowed } from "@/modules/assistant/pronouns";
import { checkFacts, type Accepted } from "@/modules/intelligence/narrative/service";

/** A tag's colour on today's list: never lime, which is not for status (page review). */
export type BriefingTone = "ink" | "danger" | "soft";

/** One person on today's list, with what one tap can do for them. */
export type BriefingItem = {
  /** "contact:<id>" or "lead:<id>": what a snooze names. */
  key: string;
  id: string;
  kind: "lead" | "contact";
  name: string;
  detail: string;
  reason: string;
  tag: { label: string; tone: BriefingTone };
  href: string;
  phone: string | null;
  /** What a follow-up task is filed on. */
  taskSubject: { type: "lead" | "account"; id: string };
};

export type ChangeCounts = { newLeads: number; won: number; checkIns: number; messagesIn: number };

type Noun = { one: string; many: string };
const B2B = { lead: { one: "Lead", many: "Leads" }, deal: { one: "Deal", many: "Deals" } };

const count = (n: number, noun: Noun) => `${n} ${(n === 1 ? noun.one : noun.many).toLowerCase()}`;

/** What changed in the last day, in the organisation's words; nothing that stayed at zero. */
export function sinceYesterday(c: ChangeCounts, words: { lead: Noun; deal: Noun } = B2B): string[] {
  const lines: string[] = [];
  if (c.newLeads)
    lines.push(
      `${c.newLeads} new ${(c.newLeads === 1 ? words.lead.one : words.lead.many).toLowerCase()}`,
    );
  if (c.won) lines.push(words === B2B ? `${c.won} won` : `${count(c.won, words.deal)} won`);
  if (c.checkIns) lines.push(`${c.checkIns} ${c.checkIns === 1 ? "check-in" : "check-ins"}`);
  if (c.messagesIn) lines.push(`${c.messagesIn} ${c.messagesIn === 1 ? "message" : "messages"} in`);
  return lines;
}

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * One row per person (page review): the same name with the same phone, or the same name at the
 * same account, is one person entered twice, so only the first (the more urgent) stays. Two
 * people who only share a name both stay.
 */
export function onePerPerson<T extends Pick<BriefingItem, "name" | "phone" | "taskSubject">>(
  items: readonly T[],
): T[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const name = nameKey(i.name);
    const digits = i.phone?.replace(/\D/g, "") ?? "";
    const keys = [
      `${name}|${i.taskSubject.type}:${i.taskSubject.id}`,
      ...(digits ? [`${name}|phone:${digits}`] : []),
    ];
    if (keys.some((k) => seen.has(k))) return false;
    for (const k of keys) seen.add(k);
    return true;
  });
}

/** The items still on the list: not snoozed until later and not put aside for good. */
export function activeItems<T extends { key: string }>(
  items: readonly T[],
  dismissals: readonly { itemKey: string; until: Date | null }[],
  now: Date = new Date(),
): T[] {
  const hidden = new Set(
    dismissals.filter((d) => d.until === null || d.until > now).map((d) => d.itemKey),
  );
  return items.filter((i) => !hidden.has(i.key));
}

export type BriefingFacts = {
  people: { name: string; reason: string }[];
  changes: string[];
};

export function briefingFacts(items: readonly BriefingItem[], changes: string[]): BriefingFacts {
  return { people: items.map((i) => ({ name: i.name, reason: i.reason })), changes };
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** The briefing when Brutus is not used or its reply is refused. */
export function templateSummary(f: BriefingFacts): string {
  const parts: string[] = [];
  const first = f.people.slice(0, 2).map((p) => `${p.name} (${lowerFirst(p.reason)})`);
  if (first.length) {
    const rest = f.people.length - first.length;
    parts.push(
      `Start with ${first.join(" and ")}${rest > 0 ? `, then ${rest} more on your list` : ""}.`,
    );
  }
  if (f.changes.length) parts.push(`Since yesterday: ${f.changes.join(", ")}.`);
  return parts.join(" ") || "Nothing needs you today.";
}

const LIMITS = { maxChars: 320, maxSentences: 3 } as const;

/** Brutus's wording, if it uses only the facts: names, reasons and counts it was given. */
export function acceptBriefing(reply: string, f: BriefingFacts): Accepted {
  const named = f.people.slice(0, 6).map((p) => p.name);
  if (reply.trim() && !pronounsAllowed(reply, named)) {
    return { ok: false, reason: "pronoun not inferred" };
  }
  return checkFacts(reply, {
    texts: [...f.people.flatMap((p) => [p.name, p.reason]), ...f.changes],
    numbers: [f.people.length],
    ownProducts: [],
    catalogue: [],
    limits: LIMITS,
  });
}

export function briefingPrompt(f: BriefingFacts, kind: string): string {
  return [
    `Write a short morning briefing for someone who works at a ${kind.toLowerCase()}.`,
    "Two or three sentences: who to contact first and why, then what changed since yesterday.",
    "Use only these facts. Do not add numbers, names or reasons that are not here.",
    "For each person, follow the pronoun note in brackets at the end of the line; when it says no gendered pronoun, use their name or their.",
    "People to contact today, most urgent first:",
    ...f.people.slice(0, 6).map((p) => `- ${p.name}: ${p.reason} (${pronounHint(p.name)})`),
    f.changes.length
      ? `Since yesterday: ${f.changes.join(", ")}.`
      : "Nothing changed since yesterday.",
  ].join("\n");
}
