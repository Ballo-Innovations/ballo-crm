import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import type { RbacUser } from "@/lib/rbac";

import { listTimeline } from "./queries";

// E2-05 against a real database; builds its own data (CI's database is empty).
const TAG = `tl${Date.now().toString(36)}`;
const admin: RbacUser = { id: "admin", role: "ADMIN", teamId: null };
let otherTeam: RbacUser;
let accountId = "";
const userIds: string[] = [];

beforeAll(async () => {
  const owner = await db.user.create({
    data: { email: `${TAG}-o@test.local`, name: "Owner", password: "x", teamId: `${TAG}-a` },
  });
  const other = await db.user.create({
    data: { email: `${TAG}-x@test.local`, name: "Other", password: "x", teamId: `${TAG}-b` },
  });
  userIds.push(owner.id, other.id);
  otherTeam = { id: other.id, role: other.role, teamId: other.teamId };
  const a = await db.account.create({
    data: { name: `${TAG} Lusaka Medical Trust`, sector: "EDUCATION_HEALTH", ownerId: owner.id },
  });
  accountId = a.id;
  const day = (d: number) => new Date(Date.UTC(2026, 10, d, 9));
  await db.engagementEvent.createMany({
    data: [
      { accountId, type: "DC_TOUR", title: "Data-centre tour", occurredAt: day(20) },
      { accountId, type: "MEETING", title: "Budget meeting", occurredAt: day(24) },
      { accountId, type: "NOTE", title: "Asked about DRaaS", occurredAt: day(25) },
      { accountId, type: "DEMO", title: "DRaaS demo", occurredAt: day(10), createdById: owner.id },
    ],
  });
});

afterAll(async () => {
  await db.account.deleteMany({ where: { id: accountId } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
});

describe("listTimeline", () => {
  it("lists every event newest first, with who logged it", async () => {
    const t = await listTimeline(admin, accountId, { types: [], limit: 20 });
    expect(t!.events.map((e) => e.title)).toEqual([
      "Asked about DRaaS",
      "Budget meeting",
      "Data-centre tour",
      "DRaaS demo",
    ]);
    expect(t!.events.at(-1)).toMatchObject({ type: "DEMO", points: 20, createdBy: "Owner" });
    expect(t!.hasMore).toBe(false);
  });

  it("filters by type", async () => {
    const t = await listTimeline(admin, accountId, { types: ["DEMO", "DC_TOUR"], limit: 20 });
    expect(t!.events.map((e) => e.type)).toEqual(["DC_TOUR", "DEMO"]);
  });

  it("pages with a limit and says when there is more", async () => {
    const t = await listTimeline(admin, accountId, { types: [], limit: 2 });
    expect(t!.events).toHaveLength(2);
    expect(t!.hasMore).toBe(true);
  });

  it("counts every type on the account for the filter chips", async () => {
    const t = await listTimeline(admin, accountId, { types: ["DEMO"], limit: 20 });
    expect(t!.counts).toEqual({ DC_TOUR: 1, MEETING: 1, NOTE: 1, DEMO: 1 });
  });

  it("returns nothing for an account the user may not see", async () => {
    expect(await listTimeline(otherTeam, accountId, { types: [], limit: 20 })).toBeNull();
  });
});
