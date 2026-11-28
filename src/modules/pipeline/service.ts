// pipeline module - Leads, opportunities, stages, Kanban.
// Owner: Dev A | Epic: E1 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import type { Role } from "@prisma/client";

import { scopeFor } from "@/lib/rbac";

import { LEAD_SECTORS, LEAD_STATUSES, type LeadListParams } from "./types";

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

/** The leads list's URL state; unknown values are dropped, never an error. */
export function parseLeadListParams(raw: Raw): LeadListParams {
  return {
    q: (first(raw.q) ?? "").trim().slice(0, 100),
    status: list(raw.status, LEAD_STATUSES),
    sector: list(raw.sector, LEAD_SECTORS),
    page: int(first(raw.page), 1),
    pageSize: int(first(raw.pageSize), LEAD_PAGE_SIZE, 100),
  };
}

export function leadListToQuery(p: LeadListParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.status.length) out.status = p.status.join(",");
  if (p.sector.length) out.sector = p.sector.join(",");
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
export function canEditLead(
  user: { id: string; role: Role },
  lead: { ownerId: string | null; status?: string },
): boolean {
  if (lead.status === "CONVERTED") return false;
  const scope = scopeFor(user.role, "records.edit");
  if (scope === "all") return true;
  return scope === "own" && (lead.ownerId === null || lead.ownerId === user.id);
}
