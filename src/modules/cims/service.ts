// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Pure business logic - no DB access, no I/O. Unit tests live next to this file.

import type { Role } from "@prisma/client";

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
