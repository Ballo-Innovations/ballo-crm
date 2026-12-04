import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { runTimedAutomations } from "./engine";
import { createRule, deleteRule, setRuleEnabled, updateRule } from "./mutations";
import { listRuleRuns, listRules } from "./queries";

// ADR-005: rules and their runs belong to one organisation. A second organisation cannot see,
// change or run them, and its records are never matched by the first one's rules.
const TAG = `ai${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let repB: SessionUser;
let ruleA: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = {
  name: `${TAG} same name`,
  trigger: "LEAD_CREATED",
  actions: [{ type: "CREATE_TASK", title: "Call", dueInDays: 1 }],
};

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("adm", "ADMIN");
  adminB = await b.user("adm", "ADMIN");
  repB = await b.user("rep", "REP");
  ruleA = (await createRule(adminA, input)).id;
  await setRuleEnabled(adminA, ruleA, true);
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("rules across organisations", () => {
  it("lists only the caller's own and allows the same name in both", async () => {
    expect(await listRules(adminB)).toEqual([]);
    const mine = await createRule(adminB, input);
    expect((await listRules(adminB)).map((r) => r.id)).toEqual([mine.id]);
  });

  it("cannot change, switch, delete or read the runs of the other's rule", async () => {
    expect((await caught(updateRule(adminB, ruleA, input))).code).toBe("NOT_FOUND");
    expect((await caught(setRuleEnabled(adminB, ruleA, false))).code).toBe("NOT_FOUND");
    expect((await caught(deleteRule(adminB, ruleA))).code).toBe("NOT_FOUND");
    expect((await caught(listRuleRuns(adminB, ruleA))).code).toBe("NOT_FOUND");
    expect((await a.db.automationRule.findUniqueOrThrow({ where: { id: ruleA } })).enabled).toBe(
      true,
    );
  });

  it("never runs one organisation's rule on the other's records", async () => {
    const lead = await createLead(repB, { company: `${TAG} B lead`, contactName: "Ruth" });
    await runTimedAutomations(b.id);
    expect(await a.db.automationRun.count()).toBe(0);
    expect(await b.db.task.count({ where: { leadId: lead.id } })).toBe(0);
  });
});
