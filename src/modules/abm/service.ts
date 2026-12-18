// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import { CommitteeRole, Tier } from "@prisma/client";
import type { SalesAssetKind, Stance } from "@prisma/client";

import { CLOSED_STAGES, type StageKey } from "@/modules/pipeline/types";

import type { SectorKey } from "@/modules/sectors/types";

import { TIERS } from "@/modules/accounts/types";
import { KEY_COMMITTEE_ROLES } from "@/modules/pipeline/types";

import {
  ABM_SORTS,
  ATTENTION_REASONS,
  STRATEGIC_TIERS,
  type AbmParams,
  type AbmSortKey,
  type AttentionReason,
  type CommitteeCell,
  type CommitteeMemberView,
  type KeyAccountSummary,
  type PlanCell,
  type PlaybookTask,
  type SortDir,
  type StrategicRow,
} from "./types";

const DEFAULT_SORT: AbmSortKey = "arr";
const DEFAULT_DIR: SortDir = "desc";
const MAX_SEARCH = 100;
const NUMERIC_SORTS = new Set<AbmSortKey>(["arr", "pipeline", "engagement"]);
const CLOSED = new Set<StageKey>(CLOSED_STAGES);

// ---------- Strategic accounts (E3-03) ----------

export function isStrategicTier(tier: Tier): boolean {
  return STRATEGIC_TIERS.includes(tier);
}

/** ARR: the sum of the account's active subscriptions (ngwee). */
export function annualRecurringRevenue(subs: { annualValue: number; active: boolean }[]): number {
  return subs.reduce((sum, s) => (s.active ? sum + s.annualValue : sum), 0);
}

/** Open pipeline: the sum of the amounts of deals not yet won or lost (ngwee). */
export function openPipeline(opps: { amount: number; stage: StageKey }[]): number {
  return opps.reduce((sum, o) => (CLOSED.has(o.stage) ? sum : sum + o.amount), 0);
}

export type RawStrategicDeal = {
  id: string;
  name: string;
  amount: number;
  stage: StageKey;
  committee: { role: CommitteeRole }[];
};

export type RawStrategicAccount = {
  id: string;
  name: string;
  city: string | null;
  sector: SectorKey;
  sectorOption: { name: string };
  tier: Tier;
  engagementScore: number;
  ownerId: string;
  owner: { name: string };
  subscriptions: { annualValue: number; active: boolean }[];
  opportunities: RawStrategicDeal[];
  accountPlan: { playbook: unknown } | null;
};

/** How a row is worked out: today in the organisation's zone, and its feature switches. */
export type StrategicRowContext = { today: string; committeeOn: boolean };

export function toStrategicRow(a: RawStrategicAccount, ctx: StrategicRowContext): StrategicRow {
  const committee = committeeCell(a.opportunities);
  const plan = a.accountPlan ? planProgress(parsePlaybook(a.accountPlan.playbook), ctx.today) : null;
  return {
    id: a.id,
    name: a.name,
    city: a.city,
    sector: a.sector,
    sectorName: a.sectorOption.name,
    tier: a.tier,
    ownerId: a.ownerId,
    owner: a.owner.name,
    engagementScore: a.engagementScore,
    arr: annualRecurringRevenue(a.subscriptions),
    pipeline: openPipeline(a.opportunities),
    openDeals: a.opportunities.filter((o) => !CLOSED.has(o.stage)).length,
    committee,
    plan,
    attention: attentionReasons({ committee, plan }, ctx.committeeOn),
  };
}

/** The biggest deal not yet won or lost (ties by name A to Z): the one the list measures. */
export function mainDeal<T extends { name: string; amount: number; stage: StageKey }>(
  deals: readonly T[],
): T | null {
  const open = deals.filter((d) => !CLOSED.has(d.stage));
  return open.sort((a, b) => b.amount - a.amount || text(a.name, b.name))[0] ?? null;
}

/** The scoring roles nobody on the committee holds yet, heaviest first. */
export function missingKeyRoles(members: readonly { role: CommitteeRole }[]): CommitteeRole[] {
  const held = new Set(members.map((m) => m.role));
  return KEY_COMMITTEE_ROLES.filter((r) => !held.has(r));
}

/** Coverage (0 to 100) and the missing roles on the biggest open deal; null with no open deal. */
export function committeeCell(deals: readonly RawStrategicDeal[]): CommitteeCell | null {
  const d = mainDeal(deals);
  if (!d) return null;
  return {
    dealId: d.id,
    dealName: d.name,
    coverage: Math.round(committeeCoverage(d.committee) * 100),
    missing: missingKeyRoles(d.committee),
  };
}

/**
 * Playbook progress for the list: done and total, the open tasks due before `today` (an ISO
 * date in the organisation's zone), and the due date of the next open task (the earliest; open
 * tasks with no date come after dated ones, so it is null only when no open task has a date).
 */
export function planProgress(playbook: readonly PlaybookTask[], today: string): PlanCell {
  const open = playbook.filter((t) => !t.done);
  const dates = open.flatMap((t) => (t.dueDate ? [t.dueDate] : [])).sort();
  return {
    done: playbook.length - open.length,
    total: playbook.length,
    overdue: dates.filter((d) => d < today).length,
    nextDue: dates[0] ?? null,
  };
}

/** When each attention reason applies: a table, not scattered ifs. */
const ATTENTION_RULES: Record<
  AttentionReason,
  (r: { committee: CommitteeCell | null; plan: PlanCell | null }, committeeOn: boolean) => boolean
> = {
  eb: (r, on) => on && !!r.committee?.missing.includes(CommitteeRole.ECONOMIC_BUYER),
  plan: (r) => r.plan === null,
  late: (r) => (r.plan?.overdue ?? 0) > 0,
};

/**
 * Why a key account needs attention: no economic buyer on its biggest open deal (only when
 * buying committees are switched on), no account plan, or overdue plan tasks.
 */
export function attentionReasons(
  r: { committee: CommitteeCell | null; plan: PlanCell | null },
  committeeOn: boolean,
): AttentionReason[] {
  return ATTENTION_REASONS.filter((k) => ATTENTION_RULES[k](r, committeeOn));
}

/** The KPIs over every key account the user may see. */
export function keyAccountSummary(rows: readonly StrategicRow[]): KeyAccountSummary {
  const sum = (f: (r: StrategicRow) => number) => rows.reduce((t, r) => t + f(r), 0);
  const covered = rows.flatMap((r) => (r.committee ? [r.committee.coverage] : []));
  return {
    total: rows.length,
    tier1: rows.filter((r) => r.tier === Tier.TIER1).length,
    tier2: rows.filter((r) => r.tier === Tier.TIER2).length,
    arr: sum((r) => r.arr),
    pipeline: sum((r) => r.pipeline),
    openDeals: sum((r) => r.openDeals),
    avgCoverage: covered.length
      ? Math.round(covered.reduce((t, c) => t + c, 0) / covered.length)
      : null,
    fullyMapped: covered.filter((c) => c === 100).length,
    withDeals: covered.length,
    plans: rows.filter((r) => r.plan).length,
    overdue: rows.filter((r) => (r.plan?.overdue ?? 0) > 0).length,
  };
}

/** Rows per tier, for the tier tabs. */
export function countByTier(rows: readonly StrategicRow[]): Record<Tier, number> {
  const out = Object.fromEntries(Object.values(Tier).map((t) => [t, 0])) as Record<Tier, number>;
  for (const r of rows) out[r.tier] += 1;
  return out;
}

/**
 * The strategic rows matching the search and filters. Never lets a Tier 3 row through, even if
 * the caller passed one in. Every search word must appear in the name, city, sector or owner.
 * `who: "me"` keeps the rows `meId` owns; `needs` keeps the rows that need attention.
 */
export function filterStrategic(
  rows: StrategicRow[],
  params: Pick<AbmParams, "q" | "tier" | "who" | "needs">,
  meId: string | null = null,
) {
  const words = params.q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (!isStrategicTier(r.tier)) return false;
    if (params.tier.length && !params.tier.includes(r.tier)) return false;
    if (params.who === "me" && r.ownerId !== meId) return false;
    if (params.needs && r.attention.length === 0) return false;
    const haystack = [r.name, r.city ?? "", r.sectorName, r.owner].join(" ").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

const text = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
const TIER_ORDER = new Map(TIERS.map((t, i) => [t, i]));

/** Coverage for sorting: an account with no open deal sorts after every covered one. */
const coverageRank = (r: StrategicRow) => r.committee?.coverage ?? 101;
/** Plan progress for sorting: no plan first, then the share of tasks done. */
const planRank = (r: StrategicRow) => (r.plan ? (r.plan.total ? r.plan.done / r.plan.total : 0) : -1);

const COMPARE: Record<AbmSortKey, (a: StrategicRow, b: StrategicRow) => number> = {
  name: (a, b) => text(a.name, b.name),
  sector: (a, b) => text(a.sectorName, b.sectorName),
  tier: (a, b) => TIER_ORDER.get(a.tier)! - TIER_ORDER.get(b.tier)!,
  owner: (a, b) => text(a.owner, b.owner),
  arr: (a, b) => a.arr - b.arr,
  pipeline: (a, b) => a.pipeline - b.pipeline,
  engagement: (a, b) => a.engagementScore - b.engagementScore,
  coverage: (a, b) => coverageRank(a) - coverageRank(b),
  plan: (a, b) => planRank(a) - planRank(b),
};

/** A sorted copy; ties break by name A to Z so the order is stable. */
export function sortStrategic(rows: StrategicRow[], sort: AbmSortKey, dir: SortDir) {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => COMPARE[sort](a, b) * sign || COMPARE.name(a, b));
}

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Reads the ABM tab's URL state; unknown values fall back to defaults instead of failing. */
export function parseAbmParams(raw: Raw): AbmParams {
  const sortRaw = first(raw.sort) ?? "";
  const desc = sortRaw.startsWith("-");
  const key = (desc ? sortRaw.slice(1) : sortRaw) as AbmSortKey;
  const known = ABM_SORTS.includes(key);
  const tiers = (Array.isArray(raw.tier) ? raw.tier : [raw.tier ?? ""]).flatMap((s) =>
    s.split(","),
  );
  return {
    q: (first(raw.q) ?? "").trim().slice(0, MAX_SEARCH),
    tier: STRATEGIC_TIERS.filter((t) => tiers.includes(t)),
    sort: known ? key : DEFAULT_SORT,
    dir: known ? (desc ? "desc" : "asc") : DEFAULT_DIR,
    who: first(raw.who) === "me" ? "me" : undefined,
    needs: first(raw.needs) === "1" ? true : undefined,
  };
}

/** The URL query for the params (always `tab=abm`), leaving out defaults. */
export function abmParamsToQuery(p: AbmParams): Record<string, string> {
  const out: Record<string, string> = { tab: "abm" };
  if (p.q) out.q = p.q;
  if (p.tier.length) out.tier = p.tier.join(",");
  if (p.sort !== DEFAULT_SORT || p.dir !== DEFAULT_DIR) {
    out.sort = `${p.dir === "desc" ? "-" : ""}${p.sort}`;
  }
  if (p.who === "me") out.who = "me";
  if (p.needs) out.needs = "1";
  return out;
}

/** The way a sort starts: numbers highest first; coverage and plan least first; text A to Z. */
export function naturalSortDir(key: AbmSortKey): SortDir {
  return NUMERIC_SORTS.has(key) ? "desc" : "asc";
}

/** Clicking a column: flip it if it is the current sort, otherwise start it its natural way. */
export function toggleAbmSort(
  current: { sort: AbmSortKey; dir: SortDir },
  key: AbmSortKey,
): { sort: AbmSortKey; dir: SortDir } {
  if (current.sort === key) return { sort: key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: naturalSortDir(key) };
}

// ---------- Account plan ----------

/** The stored playbook JSON as tasks; anything malformed is skipped, never thrown. */
export function parsePlaybook(json: unknown): PlaybookTask[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((item): PlaybookTask[] => {
    if (!item || typeof item !== "object") return [];
    const { task, done, dueDate } = item as Record<string, unknown>;
    if (typeof task !== "string" || !task.trim()) return [];
    return [
      {
        task: task.trim(),
        done: done === true,
        dueDate: typeof dueDate === "string" ? dueDate : null,
      },
    ];
  });
}

/**
 * The playbook with one task ticked or unticked (E3-04). Null when the task at that index is not
 * the one the user saw (the playbook changed since), so the caller can refuse the stale toggle.
 */
export function togglePlaybookTask(
  playbook: readonly PlaybookTask[],
  index: number,
  task: string,
  done: boolean,
): PlaybookTask[] | null {
  const current = playbook[index];
  if (!current || current.task !== task.trim()) return null;
  return playbook.map((t, i) => (i === index ? { ...t, done } : t));
}

/** Done and total counts for the checklist header. */
export function playbookProgress(playbook: readonly PlaybookTask[]): {
  done: number;
  total: number;
} {
  return { done: playbook.filter((t) => t.done).length, total: playbook.length };
}

// ---------- Committee map ----------

export type RawMember = {
  id: string;
  contactId: string;
  role: CommitteeRole;
  engaged: boolean;
  contact: { firstName: string; lastName: string; title: string | null; stance: Stance };
};

/** A committee row as the map shows it: the contact's name, title and stance with the role. */
export function toMemberView(m: RawMember): CommitteeMemberView {
  return {
    id: m.id,
    contactId: m.contactId,
    name: `${m.contact.firstName} ${m.contact.lastName}`,
    title: m.contact.title,
    stance: m.contact.stance,
    role: m.role,
    engaged: m.engaged,
  };
}

const OTHER_ROLES = [CommitteeRole.USER, CommitteeRole.INFLUENCER, CommitteeRole.BLOCKER];

/** The roles the map shows as columns: the four scoring weighs, then any other role held. */
export function mapRoles(members: { role: CommitteeRole }[]): CommitteeRole[] {
  const extra = OTHER_ROLES.filter((r) => members.some((m) => m.role === r));
  return [...KEY_COMMITTEE_ROLES, ...extra];
}

/** Members grouped by role, in the order given, so the map can show roles as columns. */
export function groupByRole(
  members: CommitteeMemberView[],
  roles: readonly CommitteeRole[],
): { role: CommitteeRole; members: CommitteeMemberView[] }[] {
  return roles.map((role) => ({
    role,
    members: members.filter((m) => m.role === role).sort((a, b) => text(a.name, b.name)),
  }));
}

// ---------- Committee coverage (scoring spec, `c_bc`) ----------

/**
 * Weight of each committee role in the coverage factor (docs/01-product/02-scoring-and-grading-
 * spec.md, "Inputs"): Economic buyer 0.4, Champion 0.3, Technical 0.2, Procurement 0.1. Other
 * roles are tracked on the map but do not add coverage.
 */
export const COMMITTEE_ROLE_WEIGHT: Readonly<Record<CommitteeRole, number>> = {
  ECONOMIC_BUYER: 0.4,
  CHAMPION: 0.3,
  TECHNICAL_BUYER: 0.2,
  PROCUREMENT: 0.1,
  USER: 0,
  INFLUENCER: 0,
  BLOCKER: 0,
};

/**
 * Buying committee coverage `c_bc`, 0 to 1: the sum of the weights of the distinct roles held on
 * the opportunity's committee (a role counts once however many contacts hold it). Rounded to two
 * decimals so 0.4 + 0.3 is exactly 0.7. The scoring engine (E4-02) multiplies the score by
 * `0.6 + 0.4 * c_bc`.
 */
export function committeeCoverage(members: readonly { role: CommitteeRole }[]): number {
  const held = new Set(members.map((m) => m.role));
  const sum = [...held].reduce((total, role) => total + COMMITTEE_ROLE_WEIGHT[role], 0);
  return Math.min(1, Math.round(sum * 100) / 100);
}

// ---------- Plan text ----------

/**
 * The objectives and strategy of a plan that "Generate from deal gaps" creates: left empty for a
 * person to write. A placeholder is never saved as content.
 */
export const EMPTY_PLAN_TEXT = { objectives: "", strategy: "" } as const;

/** The placeholder older builds saved into new plans; read back as empty. */
const LEGACY_PLACEHOLDER = "Not set yet.";

/** A stored objectives or strategy text as shown and edited: blank or the old placeholder is "". */
export function planText(stored: string): string {
  const t = stored.trim();
  return t === "" || t === LEGACY_PLACEHOLDER ? "" : stored;
}

// ---------- Role briefs: what to say to each member of the buying committee ----------

/** How to sell to one committee role: a table, not scattered ifs. */
export type RoleMessaging = {
  /** What this person is measured on, in one line. */
  focus: string;
  /** The three messages that land with this role. */
  messages: readonly [string, string, string];
  /** The kinds of proof material that convince this role, best first. */
  proof: readonly SalesAssetKind[];
  /** Questions to ask them. */
  questions: readonly [string, string];
  /** What they usually push back with, and how to answer. */
  objection: { says: string; answer: string };
  /** The next step to ask this role for. */
  ask: string;
};

export const ROLE_MESSAGING: Readonly<Record<CommitteeRole, RoleMessaging>> = {
  ECONOMIC_BUYER: {
    focus: "Return on the spend, risk to the business and how the cost compares over the contract.",
    messages: [
      "Lead with the business outcome and what it is worth, not with features.",
      "Show the total cost over the contract against what downtime or the current setup costs.",
      "Name the risk of waiting: what it costs each month the decision slips.",
    ],
    proof: ["CASE_STUDY", "PRESENTATION"],
    questions: [
      "What would make this a clear success for you in twelve months?",
      "How does a decision of this size get signed off, and by when?",
    ],
    objection: {
      says: "It costs more than we budgeted.",
      answer:
        "Compare it with the cost of an outage or of staying as you are, and offer to phase it.",
    },
    ask: "A short meeting to agree the business case and the sign-off date.",
  },
  CHAMPION: {
    focus: "Looking good inside the company and getting the project through.",
    messages: [
      "Give them the material they need to sell this internally.",
      "Agree the story together: the problem, the fix and the result.",
      "Make them the hero: credit for the outcome goes to them.",
    ],
    proof: ["PRESENTATION", "CASE_STUDY"],
    questions: [
      "Who else needs to agree, and what does each of them care about?",
      "What could stop this inside the company?",
    ],
    objection: {
      says: "I like it, but I can't push it through alone.",
      answer: "Offer to meet the people who decide with them, and give them a one-page summary.",
    },
    ask: "An introduction to the economic buyer or the technical lead.",
  },
  TECHNICAL_BUYER: {
    focus: "Whether it works, fits what they run today and is supported when it fails.",
    messages: [
      "Be specific: capacity, uptime commitments and how support is reached.",
      "Show how it fits their current network and what changes during the switch.",
      "Offer to let their team test it or visit a site where it runs.",
    ],
    proof: ["DATASHEET", "CASE_STUDY"],
    questions: [
      "What does your setup look like today, and where does it fall short?",
      "What must be true technically before you can say yes?",
    ],
    objection: {
      says: "We are not sure it will work with what we run.",
      answer: "Offer a technical session or a site visit, and share the datasheet ahead of it.",
    },
    ask: "A technical session with their team.",
  },
  PROCUREMENT: {
    focus: "Fair terms, compliance and a clean comparison with other offers.",
    messages: [
      "Make the pricing and terms easy to compare line by line.",
      "Have the compliance papers and references ready before they ask.",
      "Be clear about what is fixed and where there is room.",
    ],
    proof: ["DATASHEET", "OTHER"],
    questions: [
      "What does your process need from us, and in what order?",
      "Which other offers are we compared with, and on what?",
    ],
    objection: {
      says: "Another supplier is cheaper.",
      answer: "Compare like for like: service levels, support and the cost over the full contract.",
    },
    ask: "The list of documents and the timeline for their process.",
  },
  USER: {
    focus: "Whether their daily work gets easier and nothing breaks during the change.",
    messages: [
      "Talk about their day: what gets faster or stops failing.",
      "Explain how the switch happens and how little it disrupts them.",
      "Tell them who to call when something goes wrong.",
    ],
    proof: ["CASE_STUDY", "DATASHEET"],
    questions: ["What slows you down today?", "What would worry you about changing?"],
    objection: {
      says: "The change will disrupt our work.",
      answer:
        "Walk them through the switch plan and when it happens, and offer support on the day.",
    },
    ask: "Their input on what the switch must not break.",
  },
  INFLUENCER: {
    focus: "Being heard and backing the right choice for the company.",
    messages: [
      "Ask for their view before presenting yours.",
      "Share proof from companies like theirs.",
      "Keep them updated so they are never surprised.",
    ],
    proof: ["CASE_STUDY", "PRESENTATION"],
    questions: [
      "How do you see the options in front of the company?",
      "Who listens to you on decisions like this?",
    ],
    objection: {
      says: "We have always worked with someone else.",
      answer: "Respect that, and ask what would have to be true for them to look at a change.",
    },
    ask: "Their support when the decision is discussed.",
  },
  BLOCKER: {
    focus: "Protecting something they own: a budget, a supplier, a way of working.",
    messages: [
      "Find out what they stand to lose before arguing your case.",
      "Answer their concern directly, with evidence, not pressure.",
      "Look for a part of the outcome they can own.",
    ],
    proof: ["CASE_STUDY", "DATASHEET"],
    questions: [
      "What concerns you about this change?",
      "What would you need to see to be comfortable with it?",
    ],
    objection: {
      says: "This is not the right time.",
      answer: "Ask what would make it the right time, and agree a small first step.",
    },
    ask: "A conversation about their concern, one to one.",
  },
};

export type BriefInput = {
  role: CommitteeRole;
  stance: Stance;
  engaged: boolean;
  firstName: string;
  accountName: string;
  dealName: string;
  /** The deal's products, by name. */
  productNames: readonly string[];
  /** Key roles still missing from the committee, as labels (for a champion's ask). */
  missingRoles: readonly string[];
};

export type MemberBrief = {
  focus: string;
  /** What to say, adjusted for the person's stance and how engaged they are. */
  points: string[];
  questions: string[];
  objection: { says: string; answer: string };
  nextStep: string;
  proof: SalesAssetKind[];
};

/**
 * The brief for one committee member: the role's messages, adjusted by rules for their stance,
 * whether they are engaged and what the committee still lacks. Pure; Brutus only rewords it.
 */
export function memberBrief(i: BriefInput): MemberBrief {
  const r = ROLE_MESSAGING[i.role];
  const points: string[] = [];
  if (i.stance === "SKEPTIC") {
    points.push(`${i.firstName} is sceptical: ask what worries them before making your case.`);
  }
  points.push(...r.messages);
  if (i.productNames.length) {
    points.push(`Tie it to what ${i.accountName} is buying: ${i.productNames.join(", ")}.`);
  }
  let nextStep = r.ask;
  if (i.role === "CHAMPION" && i.missingRoles.length) {
    nextStep = `An introduction to the people still missing: ${i.missingRoles.join(", ")}.`;
  }
  if (!i.engaged) {
    nextStep = `${i.firstName} is not engaged yet, so start with a first conversation. Then aim for: ${lower(nextStep)}`;
  }
  return {
    focus: r.focus,
    points,
    questions: [...r.questions],
    objection: { ...r.objection },
    nextStep,
    proof: [...r.proof],
  };
}

function lower(s: string): string {
  return s ? s[0]!.toLowerCase() + s.slice(1) : s;
}

/** The brief as facts for Brutus: every line it may use, and nothing else. */
export function briefFacts(i: BriefInput, b: MemberBrief, materialTitle: string | null): string[] {
  return [
    `Recipient: ${i.firstName}, at ${i.accountName}`,
    `Deal: ${i.dealName}`,
    ...(i.productNames.length ? [`Products: ${i.productNames.join(", ")}`] : []),
    `What they care about: ${b.focus}`,
    ...b.points.map((p) => `Message: ${p}`),
    `Next step to ask for: ${b.nextStep}`,
    ...(materialTitle ? [`Attached material: ${materialTitle}`] : []),
  ];
}

/** The instructions Brutus gets to word a short message from the brief. */
export function briefPrompt(facts: readonly string[], sender: string): string {
  return [
    "Write a short email body (three to five sentences, no subject line, no sign-off) from a salesperson to one person on a customer's buying committee.",
    "Speak to what this person cares about and end by asking for the next step.",
    "Use only these facts. Do not add numbers, prices, product names or claims that are not here.",
    ...facts.map((f) => `- ${f}`),
    sender ? `The sender is ${sender}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The message used when Brutus can't be: the role's first message and the ask, in plain words. */
export function briefFallbackMessage(
  i: BriefInput,
  materialTitle: string | null,
  sender = "",
): string {
  const product = i.productNames.length ? ` for ${i.productNames.join(", ")}` : "";
  const lines = [
    `Hello ${i.firstName},`,
    "",
    `${i.engaged ? "Thank you for your time on" : "I am getting in touch about"} ${i.dealName}${product}. ${ROLE_OPENER[i.role]}`,
    materialTitle ? `I have included "${materialTitle}", which I think you will find useful.` : "",
    `Would you be open to this as a next step: ${lower(ROLE_MESSAGING[i.role].ask).replace(/\.$/, "")}?`,
    "",
    sender ? `Kind regards,\n${sender}` : "Kind regards",
  ];
  return lines.filter((l, n) => l !== "" || n === 1 || n === 5).join("\n");
}

const ROLE_OPENER: Readonly<Record<CommitteeRole, string>> = {
  ECONOMIC_BUYER: "I want to make sure the business case is clear and worth it for you.",
  CHAMPION: "I would like to help you make the case to your colleagues.",
  TECHNICAL_BUYER: "I want to make sure it fits your setup and that your team is confident in it.",
  PROCUREMENT: "I want to make our terms easy for you to compare and approve.",
  USER: "I want the change to make your day easier, without disruption.",
  INFLUENCER: "I would value your view on how this fits your company.",
  BLOCKER: "I would like to understand any concerns you have before we go further.",
};
