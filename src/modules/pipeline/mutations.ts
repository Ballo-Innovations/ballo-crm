// pipeline module - writes. Each takes the signed-in user explicitly so it can be tested
// against a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";

import { leadReadFilter } from "./queries";
import { canEditLead } from "./service";
import { leadInputSchema } from "./types";

const LEAD_FIELDS = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  sector: true,
  source: true,
  status: true,
  notes: true,
  ownerId: true,
  createdAt: true,
} as const;

type SavedLead = { id: string; status: string; ownerId: string | null } & Record<string, unknown>;

export async function createLead(user: SessionUser, raw: unknown) {
  assertCan(user, "records.edit");
  const data = parseInput(leadInputSchema, raw);
  // A rep's new lead is theirs; a manager's goes to the pool until assigned.
  const ownerId = user.role === "REP" ? user.id : null;
  return withAudit<SavedLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: (l) => l.id,
      action: "CREATE",
      after: (l: SavedLead) => l,
    },
    () => db.lead.create({ data: { ...data, ownerId }, select: LEAD_FIELDS }),
  );
}

export async function updateLead(user: SessionUser, leadId: string, raw: unknown) {
  assertCan(user, "records.edit");
  const before = await db.lead.findFirst({
    where: { AND: [await leadReadFilter(user), { id: leadId }] },
    select: LEAD_FIELDS,
  });
  if (!before) throw new AppError("NOT_FOUND", "That lead isn't available.");
  if (before.status === "CONVERTED") {
    throw new AppError("CONFLICT", "This lead has been converted; edit the opportunity instead.");
  }
  if (!canEditLead(user, { ownerId: before.ownerId })) {
    throw new AppError("FORBIDDEN", "Only the lead's owner or a manager can change it.");
  }
  const data = parseInput(leadInputSchema, raw);
  // Picking up an unassigned lead makes it the rep's.
  const ownerId = before.ownerId ?? (user.role === "REP" ? user.id : null);
  return withAudit<SavedLead>(
    {
      actor: user,
      entity: "Lead",
      entityId: leadId,
      action: "UPDATE",
      before,
      after: (l: SavedLead) => l,
    },
    () =>
      db.lead.update({ where: { id: leadId }, data: { ...data, ownerId }, select: LEAD_FIELDS }),
  );
}
