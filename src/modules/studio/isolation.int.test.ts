import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createPlan,
  deletePlan,
  saveBrandProfile,
  savePlanItemAsTemplate,
  updatePlan,
} from "./mutations";
import { brandForDrafts, getStudio } from "./queries";
import { EMPTY_BRAND_KIT } from "./types";

// ADR-005: a brand kit and content plans belong to one organisation. A second organisation
// cannot see, change, delete or copy them, and the database itself keeps the rows apart.
const TAG = `si${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let planA: { id: string; itemId: string };

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = {
  goal: `${TAG} fibre`,
  startsOn: "2027-01-04",
  days: 7,
  count: 2,
  channels: ["SMS"],
};

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("adm", "ADMIN");
  adminB = await b.user("adm", "ADMIN");
  await saveBrandProfile(adminA, {
    ...EMPTY_BRAND_KIT,
    tagline: `${TAG} only A`,
  });
  const plan = await createPlan(adminA, input);
  planA = { id: plan.id, itemId: plan.items[0]!.id };
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("Content studio across organisations", () => {
  it("shows B none of A's kit or plans", async () => {
    const studio = await getStudio(adminB);
    expect(studio.kitSaved).toBe(false);
    expect(studio.kit.tagline).toBe("");
    expect(studio.plans).toEqual([]);
    expect((await brandForDrafts(b.id)).facts).toEqual([]);
    expect((await getStudio(adminA)).plans.map((p) => p.id)).toEqual([planA.id]);
  });

  it("does not let B change, delete or copy A's plan", async () => {
    expect((await caught(updatePlan(adminB, planA.id, input))).code).toBe("NOT_FOUND");
    expect((await caught(deletePlan(adminB, planA.id))).code).toBe("NOT_FOUND");
    expect((await caught(savePlanItemAsTemplate(adminB, planA.itemId))).code).toBe("NOT_FOUND");
    expect(await a.db.contentPlan.count({ where: { id: planA.id } })).toBe(1);
  });

  it("keeps B's own kit apart from A's", async () => {
    await saveBrandProfile(adminB, { ...EMPTY_BRAND_KIT, tagline: `${TAG} only B` });
    expect((await getStudio(adminA)).kit.tagline).toBe(`${TAG} only A`);
    expect((await getStudio(adminB)).kit.tagline).toBe(`${TAG} only B`);
  });

  it("returns none of A's rows to B's database client, even asked by id", async () => {
    expect(await b.db.contentPlan.findMany({ where: { id: planA.id } })).toEqual([]);
    expect(await b.db.contentPlanItem.findMany({ where: { planId: planA.id } })).toEqual([]);
  });
});
