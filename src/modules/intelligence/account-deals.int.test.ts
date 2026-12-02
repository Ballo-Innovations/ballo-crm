import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { listAccountDeals } from "./queries";

// E4-04: Account 360 shows the grade badge of each open deal on the account.
const TAG = `ad${Date.now().toString(36)}`;
let org: TestOrg;
let owner: SessionUser;
let stranger: SessionUser;
let accountId = "";

beforeAll(async () => {
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "REP", `${TAG}-a`);
  stranger = await org.user("stranger", "REP", `${TAG}-b`);
  accountId = (
    await org.db.account.create({ data: { name: `${TAG} Co`, sector: "NGO", ownerId: owner.id } })
  ).id;
  const deal = (
    name: string,
    amount: number,
    stage: "QUALIFY" | "NEGOTIATE" | "CLOSED_WON" | "CLOSED_LOST",
    grade: "BRONZE" | "GOLD" | "PLATINUM",
    score: number,
  ) =>
    org.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${name}`,
        amount,
        stage,
        grade,
        score,
        ownerId: owner.id,
        closeDate: new Date(Date.now() + 30 * 86_400_000),
      },
    });
  await deal("small", 100_000_00, "QUALIFY", "BRONZE", 5);
  await deal("big", 900_000_00, "NEGOTIATE", "GOLD", 60);
  await deal("won", 2_000_000_00, "CLOSED_WON", "PLATINUM", 90);
  await deal("lost", 3_000_000_00, "CLOSED_LOST", "BRONZE", 0);
});

afterAll(async () => {
  await org?.remove();
});

describe("listAccountDeals", () => {
  it("lists the open deals only, biggest first, with grade and score", async () => {
    const deals = await listAccountDeals(owner, accountId);
    expect(deals).toEqual([
      {
        id: expect.any(String),
        name: `${TAG} big`,
        stage: "NEGOTIATE",
        grade: "GOLD",
        score: 60,
        amount: 900_000_00,
      },
      {
        id: expect.any(String),
        name: `${TAG} small`,
        stage: "QUALIFY",
        grade: "BRONZE",
        score: 5,
        amount: 100_000_00,
      },
    ]);
  });

  it("is empty for an account the user cannot see", async () => {
    expect(await listAccountDeals(stranger, accountId)).toEqual([]);
  });
});
