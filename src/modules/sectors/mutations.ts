// sectors module - writes. Each takes the signed-in user explicitly so it can be tested against
// a real database; `actions.ts` wraps them as server actions with the session user.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { sectorSettings } from "./queries";
import { planSectorSave, rowsFromProposal } from "./service";
import {
  proposedSectorsSchema,
  sectorListSchema,
  type SectorRow,
  type SectorSetting,
} from "./types";

/**
 * Saves the organisation's sector list (ADMIN only): names, order, archived, new sectors, and
 * deletes the ones left out. A sector in use cannot be deleted, only renamed or archived; keys
 * never change, so every account, lead, link and recommender rule keeps pointing at the same
 * sector. Audited with the list before and after.
 */
export async function saveSectors(user: SessionUser, raw: unknown): Promise<SectorSetting[]> {
  assertCan(user, "admin.manage");
  const rows = parseInput(sectorListSchema, raw);
  return writeSectorList(user, rows);
}

/**
 * Onboarding (ADMIN only): takes a proposed list of sector names. Matching sectors keep their
 * key, the rest are added, and the ones left out are deleted, or archived if already in use.
 */
export async function applyProposedSectors(
  user: SessionUser,
  raw: unknown,
): Promise<SectorSetting[]> {
  assertCan(user, "admin.manage");
  const names = parseInput(proposedSectorsSchema, raw);
  const current = await sectorSettings(tenantDb(user.organisationId));
  return writeSectorList(user, rowsFromProposal(current, names));
}

async function writeSectorList(user: SessionUser, rows: SectorRow[]): Promise<SectorSetting[]> {
  const db = tenantDb(user.organisationId);
  const before = await sectorSettings(db);
  const check = planSectorSave(before, rows);
  if (!check.ok) throw new AppError("CONFLICT", check.message, check.fields);
  const { keep, remove } = check.plan;

  try {
    await withAudit(
      {
        actor: user,
        entity: "SectorOption",
        entityId: user.organisationId,
        action: "UPDATE",
        before: before.map(({ key, name, archived }) => ({ key, name, archived })),
        after: {
          sectors: keep.map(({ key, name, archived }) => ({ key, name, archived })),
          remove,
        },
      },
      () =>
        db.$transaction(async (tx) => {
          // The foreign keys from Account and Lead refuse a delete that raced a new use.
          if (remove.length) await tx.sectorOption.deleteMany({ where: { key: { in: remove } } });
          for (const s of keep) {
            const data = { name: s.name, order: s.order, archived: s.archived };
            if (s.isNew) await tx.sectorOption.create({ data: { key: s.key, ...data } });
            else await tx.sectorOption.updateMany({ where: { key: s.key }, data });
          }
        }),
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      throw new AppError(
        "CONFLICT",
        "A sector you deleted has just been given to a record. Reload the page and try again.",
      );
    }
    throw err;
  }
  return sectorSettings(db);
}
