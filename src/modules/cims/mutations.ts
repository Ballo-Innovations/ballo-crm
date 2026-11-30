// cims module - writes. Each takes the signed-in user explicitly so it can be tested against a
// real database; `actions.ts` and the API routes wrap them with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { hashPassword } from "@/lib/password";
import { assertCan } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";

import { USER_FIELDS } from "./queries";
import { leavesNoAdmin } from "./service";
import { newUserSchema, userChangeSchema, type UserRow } from "./types";

/** Adds a user (ADMIN only). The password is stored hashed and never audited. */
export async function createUser(actor: SessionUser, raw: unknown): Promise<UserRow> {
  assertCan(actor, "admin.manage");
  const { password, ...data } = parseInput(newUserSchema, raw);
  const taken = await db.user.findUnique({ where: { email: data.email }, select: { id: true } });
  if (taken) {
    throw new AppError("VALIDATION", "Someone already uses this email.", {
      email: "Someone already uses this email.",
    });
  }
  const hash = await hashPassword(password);
  return withAudit<UserRow>(
    { actor, entity: "User", entityId: (u) => u.id, action: "CREATE", after: (u: UserRow) => u },
    () => db.user.create({ data: { ...data, password: hash }, select: USER_FIELDS }),
  );
}

/**
 * Changes a user's role or active status (ADMIN only). The last active ADMIN can be neither
 * demoted nor deactivated, so nobody is ever locked out of Settings.
 */
export async function changeUser(actor: SessionUser, id: string, raw: unknown): Promise<UserRow> {
  assertCan(actor, "admin.manage");
  const change = parseInput(userChangeSchema, raw);
  const before = await db.user.findUnique({ where: { id }, select: USER_FIELDS });
  if (!before) throw new AppError("NOT_FOUND", "That user isn't available.");
  const admins = await db.user.findMany({
    where: { OR: [{ role: "ADMIN" }, { id }] },
    select: { id: true, role: true, active: true },
  });
  if (leavesNoAdmin(admins, id, change)) {
    throw new AppError(
      "CONFLICT",
      "Keep at least one active admin: make someone else admin first.",
    );
  }
  return withAudit<UserRow>(
    { actor, entity: "User", entityId: id, action: "UPDATE", before, after: (u: UserRow) => u },
    () => db.user.update({ where: { id }, data: change, select: USER_FIELDS }),
  );
}
