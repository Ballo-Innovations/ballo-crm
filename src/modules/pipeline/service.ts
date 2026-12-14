// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import type { CommitteeRole, LeadChannel, LeadKind, Role } from "@prisma/client";

import { DEFAULT_TIME_ZONE, toISODate } from "@/lib/dates";
import { customParams, customParamsToQuery } from "@/modules/customfields/service";

import { canEditRecord, mayAssignTo, scopeFor, type RbacUser } from "@/lib/rbac";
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
