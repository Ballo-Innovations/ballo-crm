import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { setDeliveryOwner, setStepDone, startHandover, updateStep } from "./mutations";
import { getAccountHandovers, listHandoverTemplates, myHandoverSteps, wonToLive } from "./queries";

// E19-04, ADR-005: another organisation cannot see, tick or change this one's handovers.
const TAG = `hoi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let accountId: string;
let handoverId: string;
let itemId: string;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  const rep = await a.user("rep", "REP");
  accountId = (
    await a.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  const dealId = (
    await a.db.opportunity.create({
      data: {
        name: `${TAG} Deal`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "CLOSED_WON",
        closeDate: new Date("2031-01-31"),
      },
    })
  ).id;
  handoverId = (await startHandover(a.db, dealId, null))!;
  itemId = (await a.db.handoverItem.findFirstOrThrow({ where: { handoverId } })).id;
  await a.db.handoverTemplate.create({
    data: { productCode: null, steps: [{ label: "Ours", dueDays: 1 }] },
  });
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("handover isolation", () => {
  it("B's admin cannot read, tick or change A's handover, nor see its checklist", async () => {
    const admin = await b.user("adm", "ADMIN");
    expect(await getAccountHandovers(admin, accountId)).toBeNull();
    expect(await myHandoverSteps(admin)).toEqual([]);
    expect(await wonToLive(admin)).toEqual({ medianDays: null, live: 0, open: 0 });
    expect((await caught(setStepDone(admin, itemId, true))).code).toBe("NOT_FOUND");
    expect((await caught(updateStep(admin, itemId, { dueAt: "2031-01-01" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(setDeliveryOwner(admin, handoverId, admin.id))).code).toBe("NOT_FOUND");
    expect((await listHandoverTemplates(admin)).templates[0]).toMatchObject({ saved: false });
    expect(await startHandover(b.db, "nope", null)).toBeNull();
    expect((await a.db.handoverItem.findUniqueOrThrow({ where: { id: itemId } })).done).toBe(false);
  });
});
