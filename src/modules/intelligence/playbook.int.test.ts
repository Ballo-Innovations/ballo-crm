import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { parsePlaybook } from "@/modules/abm/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { generatePlaybook } from "./mutations";
import type { ScoreExplanation } from "./types";

// E3-05: playbook tasks derived from explanation.nextBestActions.
const TAG = `pb${Date.now().toString(36)}`;
const NOW = new Date();
let org: TestOrg;
let marketing: SessionUser;
let rep: SessionUser;
let accountId = "";
let dealId = "";

const playbook = async () =>
  parsePlaybook(
    (await org.db.accountPlan.findUnique({ where: { accountId }, select: { playbook: true } }))
      ?.playbook,
  );

beforeAll(async () => {
  org = await createTestOrg(TAG);
  const mk = org.user;
  marketing = await mk("mkt", "MARKETING");
  rep = await mk("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Bank`, sector: "BANKING", tier: "TIER1", ownerId: rep.id },
    })
  ).id;
  // Never scored: generating the playbook scores it first.
  dealId = (
    await org.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} DRaaS`,
        amount: 900_000_00,
        stage: "NEGOTIATE",
        ownerId: rep.id,
        closeDate: new Date(NOW.getTime() + 30 * 86_400_000),
      },
    })
  ).id;
  await org.db.opportunity.create({
    data: {
      accountId,
      name: `${TAG} won deal`,
      amount: 100_000_00,
      stage: "CLOSED_WON",
      ownerId: rep.id,
      closeDate: NOW,
    },
  });
});

afterAll(async () => {
  await org?.remove();
});

describe("generatePlaybook", () => {
  it("creates the plan with one task per next best action of the open deal", async () => {
    const out = await generatePlaybook(marketing, accountId, NOW);
    const deal = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    const actions = (deal.explanation as unknown as ScoreExplanation).nextBestActions;
    expect(actions.length).toBeGreaterThan(0);
    expect(actions).toContain("Add a technical stakeholder");
    const tasks = await playbook();
    expect(tasks.map((t) => t.task)).toEqual(actions.map((a) => `${a} (${TAG} DRaaS)`));
    expect(tasks.every((t) => !t.done && t.dueDate !== null)).toBe(true);
    expect(out).toEqual({ added: actions.length, total: actions.length });
    // Closed deals have no gaps to work on.
    expect(tasks.some((t) => t.task.includes("won deal"))).toBe(false);
    // The new plan's text is left empty for a person to write, not filled with a placeholder.
    const plan = await org.db.accountPlan.findUniqueOrThrow({ where: { accountId } });
    expect(plan).toMatchObject({ objectives: "", strategy: "" });
  });

  it("adds nothing when run again, and keeps a task that was ticked", async () => {
    const tasks = await playbook();
    tasks[0]!.done = true;
    await org.db.accountPlan.update({ where: { accountId }, data: { playbook: tasks } });
    const out = await generatePlaybook(marketing, accountId, NOW);
    expect(out.added).toBe(0);
    const after = await playbook();
    expect(after).toHaveLength(tasks.length);
    expect(after[0]!.done).toBe(true);
  });

  it("a new gap becomes a new task; the plan's own text is untouched", async () => {
    await org.db.accountPlan.update({
      where: { accountId },
      data: { objectives: "Grow colocation", strategy: "Land the CFO" },
    });
    const deal = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    const explanation = deal.explanation as unknown as ScoreExplanation;
    await org.db.opportunity.update({
      where: { id: dealId },
      data: {
        explanation: {
          ...explanation,
          nextBestActions: [...explanation.nextBestActions, "Position against the competitor"],
        },
      },
    });
    const out = await generatePlaybook(marketing, accountId, NOW);
    expect(out.added).toBe(1);
    expect((await playbook()).at(-1)!.task).toBe(`Position against the competitor (${TAG} DRaaS)`);
    const plan = await org.db.accountPlan.findUniqueOrThrow({ where: { accountId } });
    expect(plan).toMatchObject({ objectives: "Grow colocation", strategy: "Land the CFO" });
  });

  it("is audited", async () => {
    const rows = await org.db.auditLog.findMany({
      where: { actorId: marketing.id, entity: "AccountPlan", entityId: accountId },
      orderBy: { at: "asc" },
    });
    expect(rows.map((r) => r.action)).toEqual(["CREATE", "UPDATE", "UPDATE"]);
  });

  it("is refused for a sales rep (ABM plans and playbooks are admin, manager, marketing)", async () => {
    await expect(generatePlaybook(rep, accountId, NOW)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("is NOT_FOUND for an unknown account", async () => {
    await expect(generatePlaybook(marketing, "missing", NOW)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
