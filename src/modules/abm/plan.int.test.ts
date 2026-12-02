import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

import { saveAccountPlan, setPlaybookTaskDone } from "./mutations";
import { getAbmAccount } from "./queries";

// E3-04: the account plan editor saves objectives, strategy and playbook tasks; tasks toggle and
// persist; only roles with abm.manage (admin, manager, marketing) may change it; every write is
// audited; bad input is a field error, a stale toggle a conflict.
const TAG = `ap${Date.now().toString(36)}`;
const userIds: string[] = [];
let manager: SessionUser;
let marketing: SessionUser;
let rep: SessionUser;
let accountId = "";
let tier3Id = "";

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  const mk = async (suffix: string, role: SessionUser["role"]) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: `${TAG} ${suffix}`, password: "x", role },
    });
    userIds.push(u.id);
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  manager = await mk("manager", "MANAGER");
  marketing = await mk("mkt", "MARKETING");
  rep = await mk("rep", "REP");
  accountId = (
    await db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", tier: "TIER1", ownerId: rep.id },
    })
  ).id;
  tier3Id = (
    await db.account.create({
      data: { name: `${TAG} Small Co`, sector: "RETAIL", tier: "TIER3", ownerId: rep.id },
    })
  ).id;
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await db.account.deleteMany({ where: { id: { in: [accountId, tier3Id] } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

const PLAN = {
  objectives: "Grow colocation to 4 racks",
  strategy: "Lead with the Tier III DC tour",
  playbook: [
    { task: "Book a DC tour", done: false, dueDate: "2026-12-10" },
    { task: "Send the DRaaS proposal", done: false, dueDate: "" },
  ],
};

describe("saveAccountPlan", () => {
  it("creates the plan, audits it, and the ABM drawer reads it back", async () => {
    const saved = await saveAccountPlan(manager, accountId, PLAN);
    expect(saved.playbook).toEqual([
      { task: "Book a DC tour", done: false, dueDate: "2026-12-10" },
      { task: "Send the DRaaS proposal", done: false, dueDate: null },
    ]);
    const audit = await db.auditLog.findFirst({
      where: { entity: "AccountPlan", entityId: accountId, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(manager.id);
    const detail = await getAbmAccount(manager, accountId);
    expect(detail?.plan).toMatchObject({ objectives: PLAN.objectives, strategy: PLAN.strategy });
  });

  it("updates it for marketing and audits before and after", async () => {
    await saveAccountPlan(marketing, accountId, { ...PLAN, strategy: "Bundle DRaaS" });
    const audit = await db.auditLog.findFirst({
      where: {
        entity: "AccountPlan",
        entityId: accountId,
        action: "UPDATE",
        actorId: marketing.id,
      },
    });
    expect(audit?.before).toMatchObject({ strategy: PLAN.strategy });
    expect(audit?.after).toMatchObject({ strategy: "Bundle DRaaS" });
  });

  it("rejects blank fields with field errors", async () => {
    const err = await caught(
      saveAccountPlan(manager, accountId, { objectives: " ", strategy: "", playbook: [] }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(Object.keys(err.fields ?? {})).toEqual(
      expect.arrayContaining(["objectives", "strategy"]),
    );
  });

  it("refuses a rep, and hides Tier 3 and unknown accounts", async () => {
    expect((await caught(saveAccountPlan(rep, accountId, PLAN))).code).toBe("FORBIDDEN");
    expect((await caught(saveAccountPlan(manager, tier3Id, PLAN))).code).toBe("NOT_FOUND");
    expect((await caught(saveAccountPlan(manager, "nope", PLAN))).code).toBe("NOT_FOUND");
  });
});

describe("setPlaybookTaskDone", () => {
  it("ticks a task, persists it and audits it", async () => {
    await setPlaybookTaskDone(manager, accountId, {
      index: 1,
      task: "Send the DRaaS proposal",
      done: true,
    });
    const detail = await getAbmAccount(manager, accountId);
    expect(detail?.plan?.playbook.map((t) => t.done)).toEqual([false, true]);
    const audit = await db.auditLog.findFirst({
      where: { entity: "AccountPlan", entityId: accountId, actorId: manager.id, action: "UPDATE" },
      orderBy: { at: "desc" },
    });
    expect(audit?.after).toBeTruthy();

    await setPlaybookTaskDone(marketing, accountId, {
      index: 1,
      task: "Send the DRaaS proposal",
      done: false,
    });
    expect((await getAbmAccount(manager, accountId))?.plan?.playbook[1]?.done).toBe(false);
  });

  it("refuses a stale toggle, a rep and bad input", async () => {
    const stale = { index: 0, task: "Old task", done: true };
    expect((await caught(setPlaybookTaskDone(manager, accountId, stale))).code).toBe("CONFLICT");
    const ok = { index: 0, task: "Book a DC tour", done: true };
    expect((await caught(setPlaybookTaskDone(rep, accountId, ok))).code).toBe("FORBIDDEN");
    const bad = { index: -1, task: "x", done: "yes" };
    expect((await caught(setPlaybookTaskDone(manager, accountId, bad))).code).toBe("VALIDATION");
  });

  it("is a conflict when the account has no plan yet", async () => {
    const other = await db.account.create({
      data: { name: `${TAG} No Plan`, sector: "RETAIL", tier: "TIER2", ownerId: rep.id },
    });
    try {
      const input = { index: 0, task: "x", done: true };
      expect((await caught(setPlaybookTaskDone(manager, other.id, input))).code).toBe("CONFLICT");
    } finally {
      await db.account.delete({ where: { id: other.id } });
    }
  });
});
