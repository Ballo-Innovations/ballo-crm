// cims module - RBAC admin, audit log, API keys, data protection.
// Owner: Dev A | Epic: E8 (docs/04-delivery/03-tickets.csv)
//
// Read queries (Prisma). Everything here is for admins only.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { assertCan } from "@/lib/rbac";

import type { UserRow } from "./types";

export const USER_FIELDS = {
  id: true,
  name: true,
  email: true,
  role: true,
  teamId: true,
  active: true,
  createdAt: true,
} as const;

/** Every user, active first, then by name. ADMIN only (TC-02). */
export async function listUsers(user: SessionUser): Promise<UserRow[]> {
  assertCan(user, "admin.manage");
  return db.user.findMany({
    select: USER_FIELDS,
    orderBy: [{ active: "desc" }, { name: "asc" }],
  });
}
