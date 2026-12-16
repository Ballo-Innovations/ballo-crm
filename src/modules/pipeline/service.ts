// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import { LeadStatus } from "@prisma/client";
import type { CommitteeRole, LeadChannel, LeadKind, Role } from "@prisma/client";
import { z } from "zod";

import { DEFAULT_TIME_ZONE, toISODate } from "@/lib/dates";
import { parseInput } from "@/lib/validation";
import { FIRST_RESPONSE_HOURS } from "@/modules/leadalerts/service";

import { nurtureInputSchema } from "./nurture";
import { customParams, customParamsToQuery } from "@/modules/customfields/service";

import { canEditRecord, mayAssignTo, scopeFor, type RbacUser } from "@/lib/rbac";
import { DEFAULT_SECTOR_KEYS, type SectorKey } from "@/modules/sectors/types";

import {
  type BoardCard,
  type BoardColumn,
  type BoardParams,
  CLOSED_LEAD_STATUSES,
  GRADES,
  KEY_COMMITTEE_ROLES,
  LEAD_CHANNELS,
  LEAD_MOVE_STATUSES,
  LEAD_OWNER_FILTERS,
  LEAD_SORTS,
  LEAD_STATUSES,
  LEAD_TABS,
  WORKED_LEAD_STATUSES,
  type LeadListParams,
  type LeadMoveStatus,
  type LeadOwnerFilter,
  type LeadSort,
  type LeadTab,
  CLOSED_STAGES,
  DEFAULT_PIPELINES,
  DEFAULT_STAGES,
  DefaultStage,
  LOST_STAGE,
  MAIN_PIPELINE,
  MAX_STAGE_NAME,
  type PipelineDef,
  STAGE_KEY_PATTERN,
  type StageConfig,
  type StageKey,
  type StageRow,
  type StageSetting,
  WON_STAGE,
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
    ...ownerParam(first(raw.owner)),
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

/** The owner filter is left out unless it is one we know: `me` or `none` (the pool). */
function ownerParam(raw: string | undefined): Pick<LeadListParams, "owner"> {
  const owner = LEAD_OWNER_FILTERS.find((o) => o === raw);
  return owner ? { owner } : {};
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
  if (p.owner) out.owner = p.owner;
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
  user: { id: string; role: Role; reportIds?: readonly string[] | null },
  current: string | null | undefined,
  requested: string | null | undefined,
): string | null {
  if (requested !== undefined && mayAssignTo(user, requested)) return requested;
  if (current === undefined) return user.role === "REP" ? user.id : null;
  return current ?? (user.role === "REP" ? user.id : null);
}

/**
 * The deal's owner after an edit. Managers and admins (edit scope "all") may hand it to someone
 * else; anyone else's request, or no request, keeps the current owner. A deal always has one.
 */
export function resolveDealOwner(
  user: { id: string; role: Role; reportIds?: readonly string[] | null },
  current: string,
  requested: string | null | undefined,
): string {
  if (!requested) return current;
  return mayAssignTo(user, requested) ? requested : current;
}

export function canEditLead(
  user: { id: string; role: Role; reportIds?: readonly string[] | null },
  lead: { ownerId: string | null; status?: string },
): boolean {
  if (lead.status === "CONVERTED") return false;
  const scope = scopeFor(user.role, "records.edit");
  // A bounded manager edits the pool and their reporting line's leads (E18-02).
  if (scope === "all") return mayAssignTo(user, lead.ownerId);
  return scope === "own" && (lead.ownerId === null || lead.ownerId === user.id);
}

// ---------- Respond first and the status board (leads page review, 16 Dec 2026) ----------

const MINUTE = 60_000;

/**
 * When a lead's first reply is due: its own time when the lead engine set one (E13-18), else
 * FIRST_RESPONSE_HOURS after it came in, the same rule as the managers' daily digest.
 */
export function replyByAt(lead: { createdAt: Date; slaDueAt?: Date | null }): Date {
  return lead.slaDueAt ?? new Date(lead.createdAt.getTime() + FIRST_RESPONSE_HOURS * 3_600_000);
}

/** A lead with no reply-by time of its own is late when it came in at or before this. */
export function untimedLateBefore(now: Date): Date {
  return new Date(now.getTime() - FIRST_RESPONSE_HOURS * 3_600_000);
}

/** A new lead that nobody has called, messaged or marked as contacted is owed a first reply. */
export function owesReply(lead: { status: string; firstTouchAt?: Date | null }): boolean {
  return lead.status === LeadStatus.NEW && !lead.firstTouchAt;
}

/** What the first-reply cell says about a lead. Minutes are whole and never negative. */
export type ReplyState =
  | { kind: "overdue"; minutes: number }
  | { kind: "due"; minutes: number; soon: boolean }
  | { kind: "revisit"; at: Date }
  | { kind: "replied"; minutes: number }
  | { kind: "none" };

/** Within this many minutes of its reply-by time a new lead's countdown turns solid. */
export const REPLY_SOON_MINUTES = 60;

export function replyState(
  lead: {
    status: string;
    createdAt: Date;
    slaDueAt?: Date | null;
    firstTouchAt?: Date | null;
    revisitAt?: Date | null;
  },
  now: Date,
): ReplyState {
  if (owesReply(lead)) {
    const ms = replyByAt(lead).getTime() - now.getTime();
    if (ms <= 0) return { kind: "overdue", minutes: Math.max(1, Math.floor(-ms / MINUTE)) };
    const minutes = Math.ceil(ms / MINUTE);
    return { kind: "due", minutes, soon: minutes <= REPLY_SOON_MINUTES };
  }
  if (lead.status === LeadStatus.NURTURE && lead.revisitAt) {
    return { kind: "revisit", at: lead.revisitAt };
  }
  if (lead.firstTouchAt) {
    return { kind: "replied", minutes: replyMinutes(lead.createdAt, lead.firstTouchAt) };
  }
  return { kind: "none" };
}

/** Minutes from a lead coming in to its first reply. */
export function replyMinutes(createdAt: Date, firstTouchAt: Date): number {
  return Math.max(0, Math.round((firstTouchAt.getTime() - createdAt.getTime()) / MINUTE));
}

/** A length of time the short way: "45m", "2h 30m", "2h", "3d". */
export function shortDuration(minutes: number): string {
  const m = Math.abs(Math.round(minutes));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 24) return rest ? `${h}h ${rest}m` : `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** How long ago a lead came in, for the Age column: "5m", "3h", "12d". */
export function compactAge(createdAt: Date, now: Date): string {
  const m = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / MINUTE));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

/** The middle value, the mean of the two middle ones for an even count; null for none. */
export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** Owed leads in reply order: the earliest reply-by first, newest first on a tie. */
export function replyFirstOrder<T extends { id: string; createdAt: Date; slaDueAt?: Date | null }>(
  leads: readonly T[],
): T[] {
  return [...leads].sort(
    (a, b) =>
      replyByAt(a).getTime() - replyByAt(b).getTime() ||
      b.createdAt.getTime() - a.createdAt.getTime() ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
}

/**
 * One page across groups shown one after another, each in its own order (owed a reply, then the
 * rest): how many to skip and take from each group.
 */
export function pageAcrossGroups(
  sizes: readonly number[],
  skip: number,
  take: number,
): { skip: number; take: number }[] {
  let start = Math.max(0, skip);
  let left = Math.max(0, take);
  return sizes.map((size) => {
    const from = Math.min(start, size);
    const count = Math.max(0, Math.min(size - from, left));
    start = Math.max(0, start - size);
    left -= count;
    return { skip: from, take: count };
  });
}

/** The sort the leads page shows: the one picked, else soonest revisit for nurture, else reply first. */
export function leadPageSort(p: Pick<LeadListParams, "status" | "sort">): LeadSort {
  if (p.sort) return p.sort;
  return p.status.length === 1 && p.status[0] === LeadStatus.NURTURE ? "revisit" : "reply";
}

const TAB_STATUSES: Record<LeadTab, readonly LeadStatus[]> = {
  ALL: [],
  NEW: [LeadStatus.NEW],
  CONTACTED: [LeadStatus.CONTACTED],
  QUALIFIED: [LeadStatus.QUALIFIED],
  NURTURE: [LeadStatus.NURTURE],
  CLOSED: CLOSED_LEAD_STATUSES,
};

/** The statuses a tab lists; All is none (every worked status but nurture). */
export function leadTabStatuses(tab: LeadTab): LeadStatus[] {
  return [...TAB_STATUSES[tab]];
}

/** The tab a status filter is, or null for a mix no tab shows (an old link). */
export function leadTabOf(status: readonly LeadStatus[]): LeadTab | null {
  const key = (list: readonly LeadStatus[]) => [...new Set(list)].sort().join(",");
  return LEAD_TABS.find((t) => key(TAB_STATUSES[t]) === key(status)) ?? null;
}

/** Each tab's count from the leads per status. */
export function leadTabCounts(
  byStatus: Partial<Record<LeadStatus, number>>,
): Record<LeadTab, number> {
  const n = (s: LeadStatus) => byStatus[s] ?? 0;
  const closed = CLOSED_LEAD_STATUSES.reduce((sum, s) => sum + n(s), 0);
  return {
    ALL: n(LeadStatus.NEW) + n(LeadStatus.CONTACTED) + n(LeadStatus.QUALIFIED) + closed,
    NEW: n(LeadStatus.NEW),
    CONTACTED: n(LeadStatus.CONTACTED),
    QUALIFIED: n(LeadStatus.QUALIFIED),
    NURTURE: n(LeadStatus.NURTURE),
    CLOSED: closed,
  };
}

/** The fields a move, an owner change and their undo read and write. */
export type LeadMoveFields = {
  status: LeadStatus;
  ownerId: string | null;
  firstTouchAt: Date | null;
  revisitAt: Date | null;
  nurtureReason: string | null;
  rejectedReason: string | null;
};

/** A move asked for, checked: nurture brings its date, disqualify its reason. */
export type LeadMove =
  | { status: typeof LeadStatus.NEW | typeof LeadStatus.CONTACTED | typeof LeadStatus.QUALIFIED }
  | { status: typeof LeadStatus.NURTURE; revisitAt: Date; nurtureReason: string | null }
  | { status: typeof LeadStatus.DISQUALIFIED; reason: string };

const moveStatusSchema = z.object({
  status: z.enum(LEAD_MOVE_STATUSES, {
    error: "Pick New, Contacted, Qualified, Nurture or Disqualified.",
  }),
});

const disqualifySchema = z.object({
  reason: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : ""),
    z
      .string()
      .min(1, "Pick a reason, or say why in a few words.")
      .max(300, "Keep the reason under 300 characters."),
  ),
});

/**
 * Reads a move from the list or the board. Nurture needs a revisit date after today (and may
 * say why), disqualify needs a reason; the others need nothing more.
 */
export function parseLeadMove(raw: unknown, now: Date = new Date()): LeadMove {
  const { status } = parseInput(moveStatusSchema, raw);
  if (status === LeadStatus.NURTURE) {
    return { status, ...parseInput(nurtureInputSchema(now), raw) };
  }
  if (status === LeadStatus.DISQUALIFIED) {
    return { status, reason: parseInput(disqualifySchema, raw).reason };
  }
  return { status } as LeadMove;
}

/** Why a lead in this status cannot be moved from the list or the board; null when it can. */
export function leadMoveBlock(status: LeadStatus): string | null {
  if (status === LeadStatus.CONVERTED) return "This lead has been converted, so it stays closed.";
  if (status === LeadStatus.SUGGESTED || status === LeadStatus.REJECTED) {
    return "Review this suggestion in the review queue first.";
  }
  return null;
}

/**
 * What a move writes. Contacted and Qualified mean someone has spoken to the lead, so its first
 * reply is stamped when it has none. Leaving nurture clears the revisit date (the reason stays,
 * as with Bring back); leaving disqualified clears the reason it was disqualified for.
 */
export function planLeadMove(
  lead: Pick<LeadMoveFields, "status" | "firstTouchAt" | "rejectedReason">,
  move: LeadMove,
  now: Date,
): Partial<LeadMoveFields> {
  const data: Partial<LeadMoveFields> = { status: move.status };
  const spokenTo = move.status === LeadStatus.CONTACTED || move.status === LeadStatus.QUALIFIED;
  if (spokenTo && !lead.firstTouchAt) data.firstTouchAt = now;
  if (move.status === LeadStatus.NURTURE) {
    data.revisitAt = move.revisitAt;
    data.nurtureReason = move.nurtureReason;
  } else if (lead.status === LeadStatus.NURTURE) {
    data.revisitAt = null;
  }
  if (move.status === LeadStatus.DISQUALIFIED) data.rejectedReason = move.reason;
  else if (lead.status === LeadStatus.DISQUALIFIED && lead.rejectedReason) {
    data.rejectedReason = null;
  }
  return data;
}

/** Marks the audit rows of quick changes from the list and the board, the ones Undo reverses. */
export const LEAD_QUICK_CHANGE = "list";
/** How long a quick change can be put back. */
export const LEAD_UNDO_MINUTES = 10;

const UNDO_FIELDS = [
  "status",
  "ownerId",
  "firstTouchAt",
  "revisitAt",
  "nurtureReason",
  "rejectedReason",
] as const satisfies readonly (keyof LeadMoveFields)[];
const DATE_FIELDS: ReadonlySet<string> = new Set(["firstTouchAt", "revisitAt"]);

const asJson = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));

/**
 * What putting a quick change back writes: the audit row's `before` values for the fields it
 * changed. Null when the row is not a quick change, or when the lead no longer holds what the
 * change set (someone changed it since), so a later edit is never overwritten.
 */
export function planLeadUndo(
  current: LeadMoveFields,
  before: unknown,
  after: unknown,
): Partial<LeadMoveFields> | null {
  if (!isRecord(before) || !isRecord(after) || after.via !== LEAD_QUICK_CHANGE) return null;
  const fields = UNDO_FIELDS.filter((f) => f in after);
  if (!fields.length) return null;
  if (fields.some((f) => asJson(current[f]) !== (after[f] ?? null))) return null;
  const data: Record<string, unknown> = {};
  for (const f of fields) {
    const was = before[f] ?? null;
    if (f === "status") {
      if (!(LEAD_MOVE_STATUSES as readonly unknown[]).includes(was)) return null;
      data.status = was;
    } else if (DATE_FIELDS.has(f)) {
      if (was !== null && (typeof was !== "string" || Number.isNaN(Date.parse(was)))) return null;
      data[f] = was === null ? null : new Date(was);
    } else {
      if (was !== null && typeof was !== "string") return null;
      data[f] = was;
    }
  }
  return data as Partial<LeadMoveFields>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Whether a status can be a move's target (the board's columns and Disqualified). */
export function isMoveStatus(status: string): status is LeadMoveStatus {
  return (LEAD_MOVE_STATUSES as readonly string[]).includes(status);
}

/** The owner filter's words in a sentence: "yours", "unassigned". */
export function ownerFilterLabel(owner: LeadOwnerFilter | undefined): string | null {
  return owner === "me" ? "yours" : owner === "none" ? "unassigned" : null;
}

// ---------- Opportunities (E1-03) ----------

// ---------- Pipeline stages (ADR-005, E12-17) ----------

/** The standard win probabilities by key (scoring spec). Only where no organisation is involved. */
export const DEFAULT_STAGE_PROBABILITY: Readonly<Record<StageKey, number>> = Object.fromEntries(
  DEFAULT_STAGES.map((s) => [s.stage, s.probability]),
);

/** The list every organisation starts with, in pipeline order. */
export const DEFAULT_STAGE_CONFIG: StageConfig = DEFAULT_STAGES;

/** Every stage but won and lost is open. */
export function isOpenStage(key: StageKey): boolean {
  return !CLOSED_STAGES.includes(key);
}

/** "SITE_SURVEY" -> "Site survey": a key's words, for a stage the list does not have. */
function keyWords(key: StageKey): string {
  const words = key.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * An organisation's stage rows as one list in pipeline order: its open stages by position (the
 * main pipeline's first, then each other pipeline's in turn), then won (always 100%), then lost
 * (always 0%). A won or lost row that is missing (the app never deletes them) gets its standard
 * name. An open stage outside the main pipeline carries its pipeline's key.
 */
export function buildStageConfig(
  rows: readonly {
    key: StageKey;
    name: string;
    probability: number;
    order: number;
    pipelineKey?: string;
  }[],
  pipelines: readonly Pick<PipelineDef, "key" | "order">[] = DEFAULT_PIPELINES,
): StageConfig {
  const place = new Map(pipelines.map((p) => [p.key, p.order]));
  const at = (r: { pipelineKey?: string }) =>
    place.get(r.pipelineKey ?? MAIN_PIPELINE) ?? Number.MAX_SAFE_INTEGER;
  const open = rows
    .filter((r) => isOpenStage(r.key))
    .sort((a, b) => at(a) - at(b) || a.order - b.order || a.key.localeCompare(b.key))
    .map((r) => ({
      stage: r.key,
      name: r.name,
      probability: r.probability,
      ...(r.pipelineKey && r.pipelineKey !== MAIN_PIPELINE ? { pipeline: r.pipelineKey } : {}),
    }));
  const closed = (key: StageKey, probability: number): StageSetting => {
    const row = rows.find((r) => r.key === key);
    const standard = DEFAULT_STAGES.find((s) => s.stage === key)!;
    return { stage: key, name: row?.name ?? standard.name, probability };
  };
  return [...open, closed(WON_STAGE, 1), closed(LOST_STAGE, 0)];
}

// ---------- Pipelines (ADR-009, E22-05) ----------

/** The pipeline an open stage belongs to; null for won, lost and a key the list does not have. */
export function pipelineOfStage(config: StageConfig, key: StageKey): string | null {
  if (!isOpenStage(key)) return null;
  const found = config.find((s) => s.stage === key);
  return found ? (found.pipeline ?? MAIN_PIPELINE) : null;
}

/**
 * One pipeline's stages out of the organisation's whole list: its open stages in order, then
 * won and lost under the names this pipeline gives them. Same shape as the whole list, so the
 * board, the drawer and the stage editor work on one pipeline exactly as they did on the only one.
 */
export function stagesOfPipeline(
  config: StageConfig,
  pipelineKey: string,
  names: Pick<PipelineDef, "wonName" | "lostName"> | null = null,
): StageConfig {
  return config.flatMap((s) => {
    if (s.stage === WON_STAGE) return [{ ...s, name: names?.wonName ?? s.name }];
    if (s.stage === LOST_STAGE) return [{ ...s, name: names?.lostName ?? s.name }];
    return (s.pipeline ?? MAIN_PIPELINE) === pipelineKey ? [s] : [];
  });
}

/** The pipeline a URL or a save names, if the organisation has it; otherwise its main one. */
export function pickPipeline<P extends Pick<PipelineDef, "key">>(
  pipelines: readonly P[],
  key: string | null | undefined,
): P {
  const main = pipelines.find((p) => p.key === MAIN_PIPELINE) ?? pipelines[0];
  if (!main) throw new Error("An organisation always has its main pipeline.");
  return pipelines.find((p) => p.key === key) ?? main;
}

/** A key for a new pipeline, from its name: "Renewals" -> "RENEWALS"; never one in use. */
export function pipelineKeyFromName(name: string, taken: ReadonlySet<string>): string {
  return stageKeyFromName(name, new Set([...taken, MAIN_PIPELINE]));
}

/** The open stages, in order: the board's columns. */
export function openStages(config: StageConfig): StageSetting[] {
  return config.filter((s) => isOpenStage(s.stage));
}

/** Where a new deal starts unless one is picked: the first open stage. */
export function firstOpenStage(config: StageConfig): StageKey {
  return openStages(config)[0]?.stage ?? DefaultStage.QUALIFY;
}

/** The open stage just before won (Negotiate on the standard list): reopening lands here. */
export function lastOpenStage(config: StageConfig): StageSetting {
  const open = openStages(config);
  return open[open.length - 1] ?? DEFAULT_STAGES[3]!;
}

/** Whether the organisation's list has this stage. */
export function hasStage(config: StageConfig, key: StageKey): boolean {
  return config.some((s) => s.stage === key);
}

/** A stage's name in this organisation; a key the list does not have reads as words. */
export function stageName(config: StageConfig, key: StageKey): string {
  return config.find((s) => s.stage === key)?.name ?? keyWords(key);
}

/** Every stage's name in this organisation, by key. */
export function stageLabels(config: StageConfig): Record<StageKey, string> {
  const labels: Record<StageKey, string> = {};
  for (const s of config) labels[s.stage] = s.name;
  // Every stored deal names a stage of the list (foreign key); for anything else use stageName.
  return labels;
}

/**
 * `p_stage` for a key: the organisation's probability; won 1 and lost 0 always. A key the list
 * does not have falls back to the standard probability, else 0.
 */
export function stageProbability(config: StageConfig, key: StageKey): number {
  if (key === WON_STAGE) return 1;
  if (key === LOST_STAGE) return 0;
  return config.find((s) => s.stage === key)?.probability ?? DEFAULT_STAGE_PROBABILITY[key] ?? 0;
}

/** Whether a list is still exactly the standard one (names, probabilities and order). */
export function isStandardStageList(config: StageConfig): boolean {
  return (
    config.length === DEFAULT_STAGES.length &&
    config.every((s, i) => {
      const d = DEFAULT_STAGES[i]!;
      return s.stage === d.stage && s.name === d.name && s.probability === d.probability;
    })
  );
}

/**
 * A key for a new stage, from its name: "Site survey" -> "SITE_SURVEY". Never one the
 * organisation already has, so a stage never takes over another's deals.
 */
export function stageKeyFromName(name: string, taken: ReadonlySet<StageKey>): StageKey {
  let base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_STAGE_NAME - 4)
    .replace(/_+$/, "");
  if (!base) base = "STAGE";
  if (!/^[A-Z]/.test(base)) base = `S_${base}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const key = `${base}_${n}`;
    if (!taken.has(key)) return key;
  }
}

/**
 * Rows with no key (new, as onboarding drafts them) that share a name with one of the
 * organisation's open stages (ignoring case) take that stage's key, so saving the same draft
 * again renames nothing and moves no deal. Each existing stage is matched at most once.
 */
export function keepStageKeysByName(current: StageConfig, rows: readonly StageRow[]): StageRow[] {
  const sent = new Set(rows.flatMap((r) => (r.stage ? [r.stage] : [])));
  return rows.map((r) => {
    if (r.stage) return r;
    const match = current.find(
      (s) =>
        isOpenStage(s.stage) &&
        !sent.has(s.stage) &&
        s.name.trim().toLowerCase() === r.name.trim().toLowerCase(),
    );
    if (!match) return r;
    sent.add(match.stage);
    return { ...r, stage: match.stage };
  });
}

export type StageSavePlan = {
  /** Every stage to keep, in pipeline order (1-based), new ones with their new key. */
  keep: { key: StageKey; name: string; probability: number; order: number; isNew: boolean }[];
  /** Keys of the stages to delete. */
  remove: StageKey[];
};

export type StageSaveCheck =
  | { ok: true; plan: StageSavePlan }
  | { ok: false; message: string; fields: Record<string, string> };

const deals = (n: number) => `${n} ${n === 1 ? "deal" : "deals"}`;

/**
 * Turns the list an admin saved (already through `stageSettingsSchema`) into what to write: the
 * rows to keep in their new order and the stages to delete. A row naming a key the organisation
 * does not have is refused, so one organisation can never touch another's stages; a stage left
 * out is deleted, which is refused while any deal is in it. Won and lost keep probabilities 1
 * and 0 and always sort last.
 */
export function planStageSave(
  current: StageConfig,
  held: Readonly<Record<StageKey, number>>,
  rows: readonly StageRow[],
  /**
   * E22-05: every stage key the organisation has, when `current` is one pipeline of several, so
   * a new stage never takes the key of a stage in another pipeline.
   */
  allKeys: Iterable<StageKey> = [],
): StageSaveCheck {
  const known = new Set(current.map((s) => s.stage));
  const fields: Record<string, string> = {};
  rows.forEach((row, i) => {
    if (row.stage && !known.has(row.stage)) {
      fields[`${i}.name`] = "This stage no longer exists. Reload the page.";
    }
  });
  if (Object.keys(fields).length) {
    return { ok: false, message: "Reload the page: the stages have changed.", fields };
  }

  const sent = new Set(rows.flatMap((r) => (r.stage ? [r.stage] : [])));
  const removed = current.filter((s) => !sent.has(s.stage));
  const busy = removed.find((s) => (held[s.stage] ?? 0) > 0);
  if (busy) {
    const message = `${busy.name} still holds ${deals(held[busy.stage]!)}, so it cannot be removed. Move ${held[busy.stage] === 1 ? "it" : "them"} to another stage first.`;
    return { ok: false, message, fields: { _form: message } };
  }

  const taken = new Set([...current.map((s) => s.stage), ...allKeys]);
  const open = rows.filter((r) => !CLOSED_STAGES.includes(r.stage ?? ""));
  const closed = CLOSED_STAGES.map((key) => rows.find((r) => r.stage === key)!);
  const keep = [...open, ...closed].map((row, i) => {
    const key = row.stage ?? stageKeyFromName(row.name, taken);
    taken.add(key);
    const probability = key === WON_STAGE ? 1 : key === LOST_STAGE ? 0 : row.probability;
    return { key, name: row.name, probability, order: i + 1, isNew: !row.stage };
  });
  return { ok: true, plan: { keep, remove: removed.map((s) => s.stage) } };
}

/**
 * A refused save, ready for the stage editor (E12-18). The server names a field by the row's
 * place in what was sent ("2.name", or "stages.2.name" from onboarding); the editor shows it
 * under that row ("2.name"). The first message that belongs to no row is kept for the form.
 */
export function stageFieldErrors(fields: Record<string, string> | undefined): {
  fields: Record<string, string>;
  form: string | null;
} {
  const out: Record<string, string> = {};
  let form: string | null = null;
  for (const [key, message] of Object.entries(fields ?? {})) {
    const match = /^(?:stages\.)?(\d+)\.(name|probability)$/.exec(key);
    if (match) out[`${match[1]}.${match[2]}`] = message;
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
  stage: StageKey,
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): number {
  return Math.round(amount * stageProbability(config, stage));
}

/** "Price", or "Timing: Budget moves to Q3" when a note is given. */
export function formatLostReason(reason: string, note: string | null | undefined): string {
  const n = (note ?? "").trim();
  return n ? `${reason}: ${n}` : reason;
}

/** The close details that go with a stage: won stamps wonAt, lost keeps the reason, open clears both. */
export function closeFields(
  change: { stage: StageKey; lostReason?: string | null; lostNote?: string | null },
  now: Date,
): { wonAt: Date | null; lostReason: string | null } {
  if (change.stage === WON_STAGE) return { wonAt: now, lostReason: null };
  if (change.stage === LOST_STAGE) {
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
    ...pipelineParam(first(raw.pipeline)),
  };
}

/** `?pipeline=RENEWALS`: kept only when it could be a key and is not the main pipeline's. */
function pipelineParam(value: string | undefined): { pipeline?: string } {
  return value && value !== MAIN_PIPELINE && STAGE_KEY_PATTERN.test(value)
    ? { pipeline: value }
    : {};
}

export function boardToQuery(p: BoardParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.owner.length) out.owner = p.owner.join(",");
  if (p.grade.length) out.grade = p.grade.join(",");
  if (p.sector.length) out.sector = p.sector.join(",");
  if (p.pipeline && p.pipeline !== MAIN_PIPELINE) out.pipeline = p.pipeline;
  return out;
}

/**
 * Columns for the organisation's open stages, in its order: biggest deals first, count, totals
 * and share of the whole. A deal in a stage the list does not have (which the foreign key
 * prevents for stored deals) gets a column of its own at the end, so no deal disappears.
 */
export function buildBoard(
  cards: BoardCard[],
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): BoardColumn[] {
  const open = cards.filter((c) => isOpenStage(c.stage));
  const whole = open.reduce((n, c) => n + c.amount, 0);
  const listed = openStages(config).map((s) => s.stage);
  const strays = [...new Set(open.map((c) => c.stage))].filter((s) => !listed.includes(s));
  return [...listed, ...strays].map((stage) => {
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
  stage: StageKey,
  dir: -1 | 1,
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): StageKey | null {
  const steps = openStages(config).map((s) => s.stage);
  const i = steps.indexOf(stage);
  if (i < 0) return null;
  return steps[i + dir] ?? null;
}

/** The board after a move, before the server answers. Closing a deal takes it off the board. */
export function moveOnBoard(
  cards: BoardCard[],
  id: string,
  stage: StageKey,
  config: StageConfig = DEFAULT_STAGE_CONFIG,
): BoardCard[] {
  return cards.flatMap((c) => {
    if (c.id !== id) return [c];
    if (!isOpenStage(stage)) return [];
    return [{ ...c, stage, weightedValue: provisionalWeightedValue(c.amount, stage, config) }];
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

/**
 * E21-01: an organisation that serves people has no company to ask for on a lead; the lead is
 * filed under the person's own name. Other organisations' input is left as it is.
 */
export function withPersonCompany(
  raw: unknown,
  serves: "ORGANISATIONS" | "PEOPLE" | "BOTH",
): unknown {
  if (serves !== "PEOPLE" || typeof raw !== "object" || raw === null) return raw;
  const r = raw as Record<string, unknown>;
  const company = typeof r.company === "string" ? r.company.trim() : "";
  return company ? raw : { ...r, company: r.contactName };
}

/**
 * Whether a deal has a score to show. The column defaults to 0 (and the grade to BRONZE) until
 * the scorer runs, so 0 or null means "not scored yet": card, list and drawer all use this rule.
 */
export function isScored(score: number | null | undefined): score is number {
  return typeof score === "number" && score > 0;
}
