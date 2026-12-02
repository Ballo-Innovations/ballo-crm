import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";

import { ensureCatalogue } from "@/test/catalogue";

import { getSectorWhitespace } from "./queries";

// E5-05: the sector's whitespace matrix from the database, scoped to what the user may see.
const TAG = `ws${Date.now().toString(36)}`;
let rep: SessionUser;
let stranger: SessionUser;
const ids = { colo: "", none: "" };

beforeAll(async () => {
  await ensureCatalogue();
  const mk = async (suffix: string, teamId: string) => {
    const u = await db.user.create({
      data: { email: `${TAG}-${suffix}@test.local`, name: TAG, password: "x", role: "REP", teamId },
    });
    return { id: u.id, email: u.email, name: u.name, role: u.role, teamId: u.teamId };
  };
  rep = await mk("rep", `${TAG}-a`);
  stranger = await mk("stranger", `${TAG}-b`);
  const account = async (name: string, products: string[]) => {
    const a = await db.account.create({
      data: { name: `${TAG} ${name}`, sector: "NGO", lifecycle: "ACTIVE", ownerId: rep.id },
    });
    await db.subscription.createMany({
      data: products.map((productCode) => ({
        accountId: a.id,
        productCode,
        annualValue: 100_000_00,
        startDate: new Date("2026-01-01T00:00:00Z"),
      })),
    });
    return a.id;
  };
  ids.colo = await account("Colo Trust", ["COLO"]);
  ids.none = await account("Empty Trust", []);
  await db.engagementEvent.create({
    data: { accountId: ids.colo, type: "DEMO", title: `${TAG} demo`, productCode: "DRAAS" },
  });
});

afterAll(async () => {
  const accountIds = Object.values(ids);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accountIds } } });
  await db.account.deleteMany({ where: { id: { in: accountIds } } });
  await db.user.deleteMany({ where: { id: { in: [rep.id, stranger.id] } } });
});

describe("getSectorWhitespace", () => {
  it("marks owned and recommended products with the probability (TC-52)", async () => {
    const matrix = await getSectorWhitespace(rep, "NGO");
    expect(matrix.rows.map((r) => r.name)).toEqual([`${TAG} Colo Trust`, `${TAG} Empty Trust`]);
    expect(matrix.products).toHaveLength(8);
    const row = matrix.rows.find((r) => r.id === ids.colo)!;
    const cell = (code: string) => row.cells.find((c) => c.code === code)!;
    expect(cell("COLO")).toEqual({ code: "COLO", state: "owned" });
    // Rule 1 (0.55) plus the DRaaS demo (+0.20).
    expect(cell("DRAAS")).toEqual({ code: "DRAAS", state: "recommended", probability: 0.75 });
    expect(cell("MSEC")).toEqual({ code: "MSEC", state: "none" });
    expect(row.whitespaceValue).toBe(200_000_00);
    expect(matrix.whitespaceValue).toBe(matrix.rows.reduce((sum, r) => sum + r.whitespaceValue, 0));
  });

  it("shows a rep only the accounts they may see", async () => {
    expect((await getSectorWhitespace(stranger, "NGO")).rows).toEqual([]);
  });
});
