// abm module - Buying committees, account plans, playbooks.
// Owner: Dev C | Epic: E3 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file
// (`service.test.ts`).

import { CommitteeRole } from "@prisma/client";
import type { Stance, Tier } from "@prisma/client";

import { CLOSED_STAGES, type StageKey } from "@/modules/pipeline/types";

import type { SectorKey } from "@/modules/sectors/types";

import { TIERS } from "@/modules/accounts/types";
import { KEY_COMMITTEE_ROLES } from "@/modules/pipeline/types";

import {
  ABM_SORTS,
  STRATEGIC_TIERS,
  type AbmParams,
  type AbmSortKey,
  type CommitteeMemberView,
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

export type RawStrategicAccount = {
  id: string;
  name: string;
  city: string | null;
  sector: SectorKey;
  sectorOption: { name: string };
  tier: Tier;
  engagementScore: number;
  owner: { name: string };
  subscriptions: { annualValue: number; active: boolean }[];
  opportunities: { amount: number; stage: StageKey }[];
};

export function toStrategicRow(a: RawStrategicAccount): StrategicRow {
  return {
    id: a.id,
    name: a.name,
    city: a.city,
    sector: a.sector,
    sectorName: a.sectorOption.name,
    tier: a.tier,
    owner: a.owner.name,
    engagementScore: a.engagementScore,
    arr: annualRecurringRevenue(a.subscriptions),
    pipeline: openPipeline(a.opportunities),
  };
}

/**
 * The strategic rows matching the search and tier filter. Never lets a Tier 3 row through, even
 * if the caller passed one in. Every search word must appear in the name, city, sector or owner.
 */
export function filterStrategic(rows: StrategicRow[], params: Pick<AbmParams, "q" | "tier">) {
  const words = params.q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (!isStrategicTier(r.tier)) return false;
    if (params.tier.length && !params.tier.includes(r.tier)) return false;
    const haystack = [r.name, r.city ?? "", r.sectorName, r.owner].join(" ").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

const text = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
const TIER_ORDER = new Map(TIERS.map((t, i) => [t, i]));

const COMPARE: Record<AbmSortKey, (a: StrategicRow, b: StrategicRow) => number> = {
  name: (a, b) => text(a.name, b.name),
  sector: (a, b) => text(a.sectorName, b.sectorName),
  tier: (a, b) => TIER_ORDER.get(a.tier)! - TIER_ORDER.get(b.tier)!,
  owner: (a, b) => text(a.owner, b.owner),
  arr: (a, b) => a.arr - b.arr,
  pipeline: (a, b) => a.pipeline - b.pipeline,
  engagement: (a, b) => a.engagementScore - b.engagementScore,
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
  return out;
}

/** Clicking a column: flip it if it is the current sort, otherwise start it its natural way. */
export function toggleAbmSort(
  current: { sort: AbmSortKey; dir: SortDir },
  key: AbmSortKey,
): { sort: AbmSortKey; dir: SortDir } {
  if (current.sort === key) return { sort: key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: NUMERIC_SORTS.has(key) ? "desc" : "asc" };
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
