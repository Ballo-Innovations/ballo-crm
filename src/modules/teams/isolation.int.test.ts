import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { deleteTeam, saveTeam, saveTerritory, setMemberTeam } from "./mutations";
import { getTeamsSettings, listTeamOptions, scopeToTeam } from "./queries";

// E18-02, ADR-005: another organisation cannot see, change or be matched against these teams.
const TAG = `tmi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let managerA: SessionUser;
let repA: SessionUser;
let teamA: string;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  managerA = await a.user("mgr", "MANAGER");
  repA = await a.user("rep", "REP");
  adminB = await b.user("admin", "ADMIN");
  teamA = (await saveTeam(adminA, { name: "North", managerId: managerA.id })).id;
  await setMemberTeam(adminA, { userId: repA.id, teamId: teamA });
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("teams across organisations", () => {
  it("B sees none of A's teams, people or territories", async () => {
    expect(await listTeamOptions(adminB)).toEqual([]);
    const view = await getTeamsSettings(adminB);
    expect(view.teams).toEqual([]);
    expect(view.people.map((p) => p.id)).toEqual([adminB.id]);
    expect((await scopeToTeam(adminB, teamA)).teamId).toBeNull();
  });

  it("B cannot change A's team, move A's people, or use A's team or manager", async () => {
    expect((await caught(saveTeam(adminB, { id: teamA, name: "Taken" }))).code).toBe("NOT_FOUND");
    expect((await caught(deleteTeam(adminB, { id: teamA }))).code).toBe("NOT_FOUND");
    expect((await caught(setMemberTeam(adminB, { userId: repA.id, teamId: null }))).code).toBe(
      "NOT_FOUND",
    );
    expect(
      (await caught(saveTeam(adminB, { name: "Child", parentTeamId: teamA }))).fields?.parentTeamId,
    ).toBeTruthy();
    expect(
      (await caught(saveTeam(adminB, { name: "Led", managerId: managerA.id }))).fields?.managerId,
    ).toBeTruthy();
    expect(
      (await caught(saveTerritory(adminB, { name: "T", regions: ["Kitwe"], teamId: teamA }))).fields
        ?.teamId,
    ).toBeTruthy();

    // A is as it was.
    expect((await a.db.team.findFirstOrThrow({ where: { id: teamA } })).name).toBe("North");
    expect((await a.db.membership.findFirstOrThrow({ where: { userId: repA.id } })).teamId).toBe(
      teamA,
    );
  });

  it("the same team name may exist in both organisations", async () => {
    const north = await saveTeam(adminB, { name: "North" });
    expect(north.id).not.toBe(teamA);
  });
});
