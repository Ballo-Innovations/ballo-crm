import "server-only";

// reports module - writes (E17-07): anyone who can see records saves their own reports;
// managers and admins share them with the organisation. Only the owner changes a report.
// Every change is audited.

import { Role } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan, assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { checkDefinition, parseDefinition, STARTER_REPORTS } from "./service";
import { reportSaveSchema, type ReportDefinition } from "./types";

const SHARERS = [Role.ADMIN, Role.MANAGER] as const;

type Saved = { id: string; name: string; shared: boolean; definition: unknown };
const SELECT = { id: true, name: true, shared: true, definition: true } as const;

function checked(raw: unknown): { name: string; definition: ReportDefinition } {
  const input = parseInput(reportSaveSchema, raw);
  const errors = checkDefinition(input.definition);
  if (errors.length) throw new AppError("VALIDATION", errors.join(" "));
  return { name: input.name, definition: parseDefinition(input.definition) };
}

async function ownReport(user: SessionUser, id: string): Promise<Saved> {
  const r = await tenantDb(user.organisationId).savedReport.findFirst({
    where: { id, OR: [{ ownerId: user.id }, { shared: true }] },
    select: { ...SELECT, ownerId: true },
  });
  if (!r) throw new AppError("NOT_FOUND", "That report isn't available.");
  if (r.ownerId !== user.id)
    throw new AppError(
      "FORBIDDEN",
      "Only the person who made a report changes it. Save a copy instead.",
    );
  return r;
}

export async function createReport(user: SessionUser, raw: unknown): Promise<Saved> {
  assertCan(user, "records.view");
  const input = checked(raw);
  return withAudit<Saved>(
    {
      actor: user,
      entity: "SavedReport",
      entityId: (r) => r.id,
      action: "CREATE",
      after: (r: Saved) => r,
    },
    () =>
      tenantDb(user.organisationId).savedReport.create({
        data: { name: input.name, definition: input.definition, ownerId: user.id },
        select: SELECT,
      }),
  );
}

export async function updateReport(user: SessionUser, id: string, raw: unknown): Promise<Saved> {
  assertCan(user, "records.view");
  const before = await ownReport(user, id);
  const input = checked(raw);
  return withAudit<Saved>(
    {
      actor: user,
      entity: "SavedReport",
      entityId: id,
      action: "UPDATE",
      before,
      after: (r: Saved) => r,
    },
    () =>
      tenantDb(user.organisationId).savedReport.update({
        where: { id },
        data: { name: input.name, definition: input.definition },
        select: SELECT,
      }),
  );
}

/** Shares a report with the whole organisation, or takes it back. MANAGER or ADMIN. */
export async function shareReport(user: SessionUser, id: string, shared: boolean): Promise<Saved> {
  assertRole(user, SHARERS);
  const before = await ownReport(user, id);
  return withAudit<Saved>(
    {
      actor: user,
      entity: "SavedReport",
      entityId: id,
      action: "UPDATE",
      before,
      after: (r: Saved) => r,
    },
    () =>
      tenantDb(user.organisationId).savedReport.update({
        where: { id },
        data: { shared },
        select: SELECT,
      }),
  );
}

/** Pins a report to the owner's dashboard, or unpins it. */
export async function pinReport(user: SessionUser, id: string, pinned: boolean): Promise<Saved> {
  assertCan(user, "records.view");
  const before = await ownReport(user, id);
  const definition = { ...parseDefinition(before.definition), pinned };
  return withAudit<Saved>(
    {
      actor: user,
      entity: "SavedReport",
      entityId: id,
      action: "UPDATE",
      before,
      after: (r: Saved) => r,
    },
    () =>
      tenantDb(user.organisationId).savedReport.update({
        where: { id },
        data: { definition },
        select: SELECT,
      }),
  );
}

export async function deleteReport(user: SessionUser, id: string): Promise<void> {
  assertCan(user, "records.view");
  const before = await ownReport(user, id);
  await withAudit(
    { actor: user, entity: "SavedReport", entityId: id, action: "DELETE", before },
    () => tenantDb(user.organisationId).savedReport.delete({ where: { id } }),
  );
}

/** Saves the starter reports for the user when they have none yet; returns how many. */
export async function addStarterReports(user: SessionUser): Promise<number> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  if (await db.savedReport.count({ where: { ownerId: user.id } })) return 0;
  for (const r of STARTER_REPORTS) await createReport(user, r);
  return STARTER_REPORTS.length;
}
