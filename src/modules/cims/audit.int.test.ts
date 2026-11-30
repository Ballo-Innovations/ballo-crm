import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { changeOpportunityStage } from "@/modules/pipeline/mutations";

import { listAudit } from "./queries";
import { parseAuditParams } from "./service";

// E8-02 against a real database.
const TAG = `au${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let admin: SessionUser;
let rep: SessionUser;
let oppId: string;
let accountId: string;

beforeAll(async () => {
  const mk = async (s: string, role: SessionUser["role"]) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${s}@test.local`, name: `${TAG} ${s}`, password: "x", role },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  admin = await mk("admin", "ADMIN");
  rep = await mk("rep", "REP");
  accountId = (
    await db.account.create({ data: { name: `${TAG} Kafue`, sector: "RETAIL", ownerId: rep.id } })
  ).id;
  oppId = (
    await db.opportunity.create({
      data: {
        name: `${TAG} Racks`,
        accountId,
        ownerId: rep.id,
        amount: 100_00,
        closeDate: new Date("2027-01-31"),
      },
    })
  ).id;
  // TC-11: a Kanban move, through the real stage change.
  await changeOpportunityStage(rep, oppId, { stage: "PROPOSE" });
  // Data protection rows (E8-05 writes these for real).
  await db.auditLog.createMany({
    data: [
      {
        actorId: admin.id,
        entity: "Account",
        entityId: accountId,
        action: "EXPORT",
        at: new Date("2026-11-02T08:00:00Z"),
      },
      {
        actorId: admin.id,
        entity: "Account",
        entityId: accountId,
        action: "ERASE",
        before: { email: "x@y.zm" },
        at: new Date("2026-11-03T08:00:00Z"),
      },
    ],
  });
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: [admin.id, rep.id] } } });
  await db.opportunity.deleteMany({ where: { id: oppId } });
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: [admin.id, rep.id] } } });
});

const list = (raw: Record<string, string> = {}) => listAudit(admin, parseAuditParams(raw));

describe("listAudit", () => {
  it("shows the Kanban stage move with its stage diff and who made it (TC-70)", async () => {
    const r = await list({ entity: "Opportunity", actor: rep.id });
    const move = r.rows.find((x) => x.entityId === oppId && x.action === "UPDATE");
    expect(move).toMatchObject({
      actor: `${TAG} rep`,
      before: { stage: "QUALIFY" },
      after: { stage: "PROPOSE" },
    });
  });

  it("is newest first and paginated", async () => {
    const r = await list();
    const times = r.rows.map((x) => x.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(r.rows.length).toBeLessThanOrEqual(25);
    expect(r.page).toBe(1);
  });

  it("combines the entity, actor and date filters", async () => {
    const r = await list({
      entity: "Account",
      actor: admin.id,
      from: "2026-11-03",
      to: "2026-11-03",
    });
    expect(r.rows.map((x) => x.action)).toEqual(["ERASE"]);
    expect((await list({ entity: "Account", actor: admin.id })).rows.map((x) => x.action)).toEqual([
      "ERASE",
      "EXPORT",
    ]);
  });

  it("offers the entities and actors present as filter options", async () => {
    const r = await list();
    expect(r.entities).toEqual(expect.arrayContaining(["Account", "Opportunity"]));
    expect(r.actors.map((a) => a.id)).toEqual(expect.arrayContaining([admin.id, rep.id]));
  });

  it("finds a record by part of its id", async () => {
    const r = await list({ q: oppId.slice(2, 12) });
    expect(r.rows.every((x) => x.entityId === oppId)).toBe(true);
    expect(r.total).toBeGreaterThan(0);
  });

  it("is for admins only", async () => {
    const err = (await listAudit(rep, parseAuditParams({})).catch((e: unknown) => e)) as AppError;
    expect(err.code).toBe("FORBIDDEN");
  });
});
