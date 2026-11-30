// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import type { Role } from "@prisma/client";

import type { AuditParams } from "./types";

// ---------- Users & Roles (E8-01) ----------

/** Whether applying `change` to user `id` would leave no active ADMIN (it must be refused). */
export function leavesNoAdmin(
  users: { id: string; role: Role; active: boolean }[],
  id: string,
  change: { role?: Role; active?: boolean },
): boolean {
  const isAdmin = (u: { role: Role; active: boolean }) => u.role === "ADMIN" && u.active;
  const before = users.filter(isAdmin).length;
  const after = users
    .map((u) => (u.id === id ? { ...u, ...change } : u))
    .filter((u) => isAdmin({ role: u.role, active: u.active ?? true })).length;
  return before > 0 && after === 0;
}

// ---------- Audit log (E8-02) ----------

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function words(v: string | string[] | undefined, ok: RegExp): string[] {
  const values = (Array.isArray(v) ? v : [v ?? ""]).flatMap((s) => s.split(","));
  return [...new Set(values.map((s) => s.trim()).filter((s) => ok.test(s)))];
}

/** The audit log's URL state; anything unreadable is dropped, never an error. */
export function parseAuditParams(raw: Raw): AuditParams {
  const day = (v: string | undefined) => (v && DAY.test(v) ? v : null);
  const page = Number(first(raw.page));
  return {
    q: (first(raw.q) ?? "").trim().slice(0, 60),
    entity: words(raw.entity, /^[A-Za-z]{1,40}$/),
    actor: words(raw.actor, /^[\w-]{1,40}$/),
    from: day(first(raw.from)),
    to: day(first(raw.to)),
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

export function auditToQuery(p: AuditParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (p.q) out.q = p.q;
  if (p.entity.length) out.entity = p.entity.join(",");
  if (p.actor.length) out.actor = p.actor.join(",");
  if (p.from) out.from = p.from;
  if (p.to) out.to = p.to;
  if (p.page !== 1) out.page = String(p.page);
  return out;
}

/** The start of a Lusaka calendar day (UTC+2, no daylight saving) as a UTC instant. */
export function lusakaDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+02:00`);
}

/** An expanded audit row: each field that appears before or after, by name. */
export function diffRows(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): { field: string; before: unknown; after: unknown }[] {
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
  return fields.map((field) => ({
    field,
    before: before?.[field] ?? null,
    after: after?.[field] ?? null,
  }));
}
