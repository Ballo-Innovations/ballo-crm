import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { listBoard } from "./queries";
import { parseBoardParams } from "./service";

// E1-04 board query against a real database, with its own users, accounts and deals.
const TAG = `kb${Date.now().toString(36)}`;
let org: TestOrg;
let rep: SessionUser;
let teammate: SessionUser;
let otherTeam: SessionUser;
let manager: SessionUser;

const board = (user: SessionUser, raw: Record<string, string> = {}) =>
  listBoard(user, parseBoardParams({ ...raw, q: TAG }));
const names = async (user: SessionUser, raw: Record<string, string> = {}) =>
  (await board(user, raw)).cards.map((c) => c.name.replace(`${TAG} `, "")).sort();

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  teammate = await org.user("mate", "REP", `${TAG}-a`);
  otherTeam = await org.user("other", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER", null);
  const acc = async (name: string, sector: "RETAIL" | "MINING", ownerId: string) =>
    (await org.db.account.create({ data: { name: `${TAG} ${name}`, sector, ownerId } })).id;
  const retail = await acc("Kafue Foods", "RETAIL", rep.id);
  const mining = await acc("Ndola Mines", "MINING", teammate.id);
  const far = await acc("Far Away Ltd", "RETAIL", otherTeam.id);
  const opp = (
    name: string,
    accountId: string,
    ownerId: string,
    stage: "QUALIFY" | "PROPOSE" | "CLOSED_WON" | "CLOSED_LOST",
    grade: "GOLD" | "BRONZE",
  ) =>
    org.db.opportunity.create({
      data: {
        name: `${TAG} ${name}`,
        accountId,
        ownerId,
        stage,
        grade,
        amount: 100_000_00,
        closeDate: new Date("2027-01-31"),
      },
    });
  await opp("Racks", retail, rep.id, "QUALIFY", "GOLD");
  await opp("Fibre", mining, teammate.id, "PROPOSE", "BRONZE");
  await opp("Won deal", retail, rep.id, "CLOSED_WON", "GOLD");
  await opp("Lost deal", retail, rep.id, "CLOSED_LOST", "GOLD");
  await opp("Elsewhere", far, otherTeam.id, "QUALIFY", "GOLD");
  // assigned to the rep on another team's account (deal owner reassignment)
  await opp("Handed over", far, rep.id, "QUALIFY", "GOLD");
});

afterAll(() => org.remove());

describe("listBoard", () => {
  it("shows open deals only, with the account name", async () => {
    expect(await names(manager)).toEqual(["Elsewhere", "Fibre", "Handed over", "Racks"]);
    const racks = (await board(manager)).cards.find((c) => c.name.endsWith("Racks"));
    expect(racks).toMatchObject({ account: `${TAG} Kafue Foods`, stage: "QUALIFY", grade: "GOLD" });
  });

  it("shows a rep their team's deals, not another team's", async () => {
    expect(await names(rep)).not.toContain("Elsewhere");
    expect(await names(otherTeam)).toEqual(["Elsewhere", "Handed over"]);
  });

  it("shows a rep a deal assigned to them on another team's account", async () => {
    expect(await names(rep)).toEqual(["Fibre", "Handed over", "Racks"]);
  });

  it("filters by owner, grade and the account's sector, ANDed together", async () => {
    expect(await names(manager, { owner: teammate.id })).toEqual(["Fibre"]);
    expect(await names(manager, { grade: "GOLD" })).toEqual(["Elsewhere", "Handed over", "Racks"]);
    expect(await names(manager, { sector: "MINING" })).toEqual(["Fibre"]);
    expect(await names(manager, { grade: "GOLD", sector: "RETAIL", owner: rep.id })).toEqual([
      "Handed over",
      "Racks",
    ]);
  });

  it("offers the owners the user can see as filter options", async () => {
    const owners = (await board(rep)).owners.map((o) => o.id);
    expect(owners).toEqual(expect.arrayContaining([rep.id, teammate.id]));
    expect(owners).not.toContain(otherTeam.id);
  });
});
