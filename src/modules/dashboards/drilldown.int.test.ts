import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ensureCatalogue } from "@/test/catalogue";

import { getSectorDrilldown } from "./queries";

// E6-03: the sector drilldown from the database.
const TAG = `dd${Date.now().toString(36)}`;
const NOW = new Date();
let manager: SessionUser;
let rep: SessionUser;
const ids = { big: "", small: "" };

beforeAll(async () => {
  await ensureCatalogue();
  const mk = async (suffix: string, role: "MANAGER" | "REP") => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: TAG, password: "x", role },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  manager = await mk("manager", "MANAGER");
  rep = await mk("rep", "REP");
  const account = async (name: string, value: number) => {
    const a = await db.account.create({
      data: { name: `${TAG} ${name}`, sector: "TELECOMS", city: "Kitwe", ownerId: rep.id },
    });
    await db.subscription.create({
      data: {
        accountId: a.id,
        productCode: "FIB",
        annualValue: value,
        startDate: new Date("2025-01-01T00:00:00Z"),
      },
    });
    return a.id;
  };
  ids.big = await account("Big ISP", 2_000_000_000);
  ids.small = await account("Small ISP", 1);
  await db.opportunity.createMany({
    data: [
      { name: `${TAG} huge`, weightedValue: 2_000_000_000, stage: "NEGOTIATE" as const },
      { name: `${TAG} won`, weightedValue: 2_100_000_000, stage: "CLOSED_WON" as const },
    ].map((d) => ({
      ...d,
      accountId: ids.big,
      amount: d.weightedValue,
      ownerId: rep.id,
      closeDate: new Date(NOW.getTime() + 30 * 86_400_000),
    })),
  });
});

afterAll(async () => {
  const accountIds = Object.values(ids);
  await db.opportunity.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { id: { in: [manager.id, rep.id] } } });
});

describe("getSectorDrilldown", () => {
  it("lists the sector's accounts by ARR with their open deals", async () => {
    const d = await getSectorDrilldown(manager, "TELECOMS", NOW);
    expect(d.accounts[0]).toMatchObject({
      id: ids.big,
      name: `${TAG} Big ISP`,
      city: "Kitwe",
      arr: 2_000_000_000,
      openDeals: 1,
      pipeline: 2_000_000_000,
    });
    const arrs = d.accounts.map((a) => a.arr);
    expect(arrs).toEqual([...arrs].sort((a, b) => b - a));
    expect(d.accounts.some((a) => a.id === ids.small)).toBe(true);
  });

  it("its summary row, trend and mix agree with each other", async () => {
    const d = await getSectorDrilldown(manager, "TELECOMS", NOW);
    expect(d.vsi.sector).toBe("TELECOMS");
    expect(d.vsi.arr).toBe(d.accounts.reduce((n, a) => n + a.arr, 0));
    expect(d.trend).toHaveLength(12);
    expect(d.trend.at(-1)!.arr).toBe(d.vsi.arr);
    expect(d.mix.reduce((n, s) => n + s.arr, 0)).toBe(d.vsi.arr);
    expect(d.mix.find((s) => s.code === "FIB")!.name).toBe("Dedicated Fibre Internet");
  });

  it("top opportunities are the biggest open deals, never closed ones", async () => {
    const d = await getSectorDrilldown(manager, "TELECOMS", NOW);
    expect(d.topDeals[0]).toMatchObject({ name: `${TAG} huge`, account: `${TAG} Big ISP` });
    expect(d.topDeals.length).toBeLessThanOrEqual(5);
    expect(d.topDeals.some((o) => o.name === `${TAG} won`)).toBe(false);
  });

  it("is refused for a sales rep", async () => {
    await expect(getSectorDrilldown(rep, "TELECOMS", NOW)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
