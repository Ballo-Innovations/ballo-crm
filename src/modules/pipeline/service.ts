// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import type { CommitteeRole, LeadChannel, LeadKind, Role, Stage } from "@prisma/client";

import { DEFAULT_TIME_ZONE, toISODate } from "@/lib/dates";
import { customParams, customParamsToQuery } from "@/modules/customfields/service";

import { canEditRecord, scopeFor, type RbacUser } from "@/lib/rbac";
import { DEFAULT_SECTOR_KEYS, type SectorKey } from "@/modules/sectors/types";

import {
  type BoardCard,
  type BoardColumn,
  type BoardParams,
  GRADES,
  KEY_COMMITTEE_ROLES,
  LEAD_CHANNELS,
  LEAD_SORTS,
  LEAD_STATUSES,
  WORKED_LEAD_STATUSES,
  type LeadListParams,
  OPEN_STAGES,
  type OpenStage,
  STAGE_LABEL,
  type StageConfig,
  STAGES,
  type StageSetting,
} from "./types";

export const LEAD_PAGE_SIZE = 25;

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function list<T extends string>(v: string | string[] | undefined, allowed: readonly T[]): T[] {
  const values = (Array.isArray(v) ? v : [v ?? ""]).flatMap((s) => s.split(","));
  return [...new Set(values)].filter((s): s is T => (allowed as readonly string[]).includes(s));
}

function int(v: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

/** The leads list's URL state; unknown values (sectors the organisation lacks) are dropped. */
export function parseLeadListParams(
  raw: Raw,
  sectorKeys: readonly SectorKey[] = DEFAULT_SECTOR_KEYS,
): LeadListParams {
  return {
    q: (first(raw.q) ?? "").trim().slice(0, 100),
    status: list(raw.status, WORKED_LEAD_STATUSES),
    sector: list(raw.sector, sectorKeys),
    ...channelParam(list(raw.channel, LEAD_CHANNELS)),
    ...sortParam(first(raw.sort)),
    ...customParams(raw),
    page: int(first(raw.page), 1),
    pageSize: int(first(raw.pageSize), LEAD_PAGE_SIZE, 100),
  };
}

/** The channel filter is left out of the params when empty, so old links stay the same. */
function channelParam(channel: LeadChannel[]): Pick<LeadListParams, "channel"> {
  return channel.length ? { channel } : {};
}

/** The sort is left out of the params unless it is one we know, as the channel filter is. */
function sortParam(raw: string | undefined): Pick<LeadListParams, "sort"> {
  const sort = LEAD_SORTS.find((s) => s === raw);
  return sort ? { sort } : {};
}

export function leadListToQuery(p: LeadListParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.status.length) out.status = p.status.join(",");
  if (p.sector.length) out.sector = p.sector.join(",");
  if (p.channel?.length) out.channel = p.channel.join(",");
  if (p.sort) out.sort = p.sort;
  Object.assign(out, customParamsToQuery(p));
  if (p.page !== 1) out.page = String(p.page);
  if (p.pageSize !== LEAD_PAGE_SIZE) out.pageSize = String(p.pageSize);
  return out;
}

/** How long a lead has waited: "Today", "1 day", "14 days". */
export function leadAge(createdAt: Date, now: Date = new Date()): string {
  const days = Math.floor((now.getTime() - createdAt.getTime()) / 86_400_000);
  if (days < 1) return "Today";
  return days === 1 ? "1 day" : `${days} days`;
}

/**
 * Reps edit their own leads and the unassigned pool; managers and admins edit any; other roles
 * none. A converted lead is closed (edit its opportunity instead).
 */
/**
 * The lead's owner after a save. A rep's new lead is theirs and a rep picking up a pool lead owns
 * it; a rep cannot hand a lead to someone else. Managers and admins (edit scope "all") may set
 * the owner or send it back to the pool; when they say nothing, a new lead goes to the pool and
 * an existing one keeps its owner. `current` is undefined for a new lead.
 */
export function resolveLeadOwner(
  user: { id: string; role: Role },
  current: string | null | undefined,
  requested: string | null | undefined,
): string | null {
  const canAssign = scopeFor(user.role, "records.edit") === "all";
  if (canAssign && requested !== undefined) return requested;
  if (current === undefined) return user.role === "REP" ? user.id : null;
  return current ?? (user.role === "REP" ? user.id : null);
}

/**
 * The deal's owner after an edit. Managers and admins (edit scope "all") may hand it to someone
 * else; anyone else's request, or no request, keeps the current owner. A deal always has one.
 */
export function resolveDealOwner(
  user: { id: string; role: Role },
  current: string,
  requested: string | null | undefined,
): string {
  if (!requested) return current;
  return scopeFor(user.role, "records.edit") === "all" ? requested : current;
}

export function canEditLead(
  user: { id: string; role: Role },
  lead: { ownerId: string | null; status?: string },
): boolean {
  if (lead.status === "CONVERTED") return false;
  const scope = scopeFor(user.role, "records.edit");
  if (scope === "all") return true;
  return scope === "own" && (lead.ownerId === null || lead.ownerId === user.id);
}

// ---------- Opportunities (E1-03) ----------

/** Stage probability `p_stage`, from the scoring spec's Inputs table. */
export const STAGE_PROBABILITY: Record<Stage, number> = {
  QUALIFY: 0.1,
  DISCOVER: 0.25,
  PROPOSE: 0.5,
  NEGOTIATE: 0.75,
  CLOSED_WON: 1,
  CLOSED_LOST: 0,
};

// ---------- Stage settings (ADR-005) ----------

/** The scoring spec's names and probabilities: what an organisation has until it changes them. */
export const DEFAULT_STAGE_CONFIG: StageConfig = Object.fromEntries(
  STAGES.map((stage) => [
    stage,
    { stage, name: STAGE_LABEL[stage], probability: STAGE_PROBABILITY[stage], enabled: true },
  ]),
) as StageConfig;

/**
 * An organisation's saved settings over the defaults. Won is always 100% and lost 0%, and
 * neither can be switched off: only their names are the organisation's to choose.
 */
export function buildStageConfig(saved: readonly StageSetting[]): StageConfig {
  const config = { ...DEFAULT_STAGE_CONFIG };
  for (const setting of saved) {
    const closed = !isOpen(setting.stage);
    config[setting.stage] = {
      stage: setting.stage,
      name: setting.name,
      probability: closed ? STAGE_PROBABILITY[setting.stage] : setting.probability,
      enabled: closed ? true : setting.enabled,
    };
  }
  return config;
}

/** The open stages this organisation uses, in pipeline order: its board columns. */
export function enabledOpenStages(config: StageConfig): OpenStage[] {
  return OPEN_STAGES.filter((stage) => config[stage].enabled);
}

/** Every stage's name in this organisation. */
export function stageLabels(config: StageConfig): Record<Stage, string> {
  return Object.fromEntries(STAGES.map((stage) => [stage, config[stage].name])) as Record<
    Stage,
    string
  >;
}

/**
 * A refused save, ready for the stage editor (E12-18). The server names a field by the stage's
 * place in what was sent ("2.name", or "stages.2.name" from onboarding); the editor shows
 * messages by stage ("PROPOSE.name"). The first message that belongs to no stage field is kept
 * for the form as a whole.
 */
export function stageFieldErrors(
  fields: Record<string, string> | undefined,
  sent: readonly { stage: Stage }[],
): { fields: Record<string, string>; form: string | null } {
  const out: Record<string, string> = {};
  let form: string | null = null;
  for (const [key, message] of Object.entries(fields ?? {})) {
    const match = /^(?:stages\.)?(\d+)\.(name|probability|enabled)$/.exec(key);
    const stage = match ? sent[Number(match[1])]?.stage : undefined;
    if (match && stage) out[`${stage}.${match[2]}`] = message;
    else form ??= message;
  }
  return { fields: out, form };
}

/**
 * amount x p_stage, in whole ngwee. A stand-in until the scoring engine (E4) writes the full
 * weighted value (which also lifts it by the score); it overwrites this when it recomputes.
 */
export function provisionalWeightedValue(
  amount: number,
  stage: Stage,
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): number {
  return Math.round(amount * config[stage].probability);
}

/** "Price", or "Timing: Budget moves to Q3" when a note is given. */
export function formatLostReason(reason: string, note: string | null | undefined): string {
  const n = (note ?? "").trim();
  return n ? `${reason}: ${n}` : reason;
}

/** The close details that go with a stage: won stamps wonAt, lost keeps the reason, open clears both. */
export function closeFields(
  change: { stage: Stage; lostReason?: string | null; lostNote?: string | null },
  now: Date,
): { wonAt: Date | null; lostReason: string | null } {
  if (change.stage === "CLOSED_WON") return { wonAt: now, lostReason: null };
  if (change.stage === "CLOSED_LOST") {
    return {
      wonAt: null,
      lostReason: formatLostReason(change.lostReason ?? "Other", change.lostNote),
    };
  }
  return { wonAt: null, lostReason: null };
}

/** Owners, managers and admins change a deal; teammates and read-only roles do not. */
export function canEditOpportunity(user: RbacUser, opp: { ownerId: string }): boolean {
  return canEditRecord(user, opp);
}

// ---------- Board (E1-04) ----------

function ids(v: string | string[] | undefined): string[] {
  const values = (Array.isArray(v) ? v : [v ?? ""]).flatMap((s) => s.split(","));
  return [...new Set(values.map((s) => s.trim()).filter((s) => /^[\w-]{1,40}$/.test(s)))];
}

/** The board's URL state; unknown values (sectors the organisation lacks) are dropped. */
export function parseBoardParams(
  raw: Raw,
  sectorKeys: readonly SectorKey[] = DEFAULT_SECTOR_KEYS,
): BoardParams {
  return {
    q: (first(raw.q) ?? "").trim().slice(0, 100),
    owner: ids(raw.owner),
    grade: list(raw.grade, GRADES),
    sector: list(raw.sector, sectorKeys),
  };
}

export function boardToQuery(p: BoardParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.owner.length) out.owner = p.owner.join(",");
  if (p.grade.length) out.grade = p.grade.join(",");
  if (p.sector.length) out.sector = p.sector.join(",");
  return out;
}

function isOpen(s: Stage): s is OpenStage {
  return (OPEN_STAGES as readonly Stage[]).includes(s);
}

/**
 * Columns for the open stages the organisation uses: biggest deals first, count, totals and
 * share of the whole. A stage that was switched off while it still held deals keeps its column,
 * so no deal disappears from the board.
 */
export function buildBoard(
  cards: BoardCard[],
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): BoardColumn[] {
  const open = cards.filter((c) => isOpen(c.stage));
  const whole = open.reduce((n, c) => n + c.amount, 0);
  const columns = OPEN_STAGES.filter(
    (stage) => config[stage].enabled || open.some((c) => c.stage === stage),
  );
  return columns.map((stage) => {
    const here = open.filter((c) => c.stage === stage).sort((a, b) => b.amount - a.amount);
    const total = here.reduce((n, c) => n + c.amount, 0);
    return {
      stage,
      cards: here,
      count: here.length,
      total,
      // the scored weighted_value the engine stores, so the column agrees with the deal
      weighted: here.reduce((n, c) => n + c.weightedValue, 0),
      share: whole ? total / whole : 0,
    };
  });
}

/** The next open stage left (-1) or right (+1), or null at either end. */
export function stageStep(
  stage: Stage,
  dir: -1 | 1,
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): OpenStage | null {
  // Among the stages in use, plus the deal's own if it sits in one that was switched off.
  const steps = OPEN_STAGES.filter((s) => config[s].enabled || s === stage);
  const i = (steps as readonly Stage[]).indexOf(stage);
  if (i < 0) return null;
  return steps[i + dir] ?? null;
}

/** The board after a move, before the server answers. Closing a deal takes it off the board. */
export function moveOnBoard(cards: BoardCard[], id: string, stage: Stage): BoardCard[] {
  return cards.flatMap((c) => {
    if (c.id !== id) return [c];
    if (!isOpen(stage)) return [];
    return [{ ...c, stage, weightedValue: provisionalWeightedValue(c.amount, stage) }];
  });
}

// ---------- Drawer (E1-05) ----------

/** The scoring roles nobody on the committee holds yet, most important first. */
export function missingCommitteeRoles(members: { role: CommitteeRole }[]): CommitteeRole[] {
  const held = new Set(members.map((m) => m.role));
  return KEY_COMMITTEE_ROLES.filter((r) => !held.has(r));
}

/** "Closes in 12 days", "Closes today", "3 days overdue", counted in Lusaka calendar days. */
export function closeDateLabel(
  closeDate: Date,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  // Today in the organisation's zone (E12-16); a close date is a calendar date at UTC midnight.
  const today = Date.parse(`${toISODate(now, { timeZone })}T00:00:00Z`);
  const close = Date.parse(`${closeDate.toISOString().slice(0, 10)}T00:00:00Z`);
  const days = Math.round((close - today) / 86_400_000);
  if (days === 0) return "Closes today";
  if (days === 1) return "Closes tomorrow";
  if (days > 1) return `Closes in ${days} days`;
  return days === -1 ? "1 day overdue" : `${-days} days overdue`;
}

// ---------- Lead convert (E1-02) ----------

/** "Mary Jane Banda" -> Mary / Jane Banda; a single name has an empty last name. */
export function splitContactName(full: string): { firstName: string; lastName: string } {
  const [firstName = "", ...rest] = full.trim().split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

/**
 * The account a lead converts onto without asking (E13-03): a RENEWAL, EXPANSION or WINBACK
 * lead already sits on its existing account. A NEW_BUSINESS lead, or one with no account,
 * returns null and the person picks or creates the account as before.
 */
export function accountForConvert(lead: {
  kind: LeadKind;
  accountId: string | null;
}): string | null {
  return lead.kind !== "NEW_BUSINESS" && lead.accountId ? lead.accountId : null;
}
