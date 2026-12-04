import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { changeOpportunityStage } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  saveHandoverTemplate,
  setDeliveryOwner,
  setStepDone,
  startHandover,
  updateStep,
} from "./mutations";
import { getAccountHandovers, listHandoverTemplates, myHandoverSteps, wonToLive } from "./queries";

// E19-04 against a real database: a win makes one handover from the checklist, the account
// moves Prospect -> Onboarding -> Active, steps are ticked off, overdue steps raise one insight.
const TAG = `ho${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let delivery: SessionUser;
let readonly: SessionUser;
let accountId: string;
let dealId: string;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("adm", "ADMIN");
  rep = await org.user("rep", "REP");
  delivery = await org.user("ops", "MANAGER");
  readonly = await org.user("ro", "READONLY");
  await org.db.product.create({
    data: { code: "FIB", name: `${TAG} Fibre`, category: "Connectivity", listPrice: 1 },
  });
  accountId = (
    await org.db.account.create({
      data: {
        name: `${TAG} Kafue Foods`,
        sector: "RETAIL",
        ownerId: rep.id,
        lifecycle: "PROSPECT",
      },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Fibre link`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "NEGOTIATE",
        closeDate: new Date("2031-01-31"),
        productCodes: ["FIB"],
      },
    })
  ).id;
});

afterAll(() => org.remove());

describe("checklists in Settings", () => {
  it("admins keep a checklist per product; others cannot", async () => {
    expect(
      (await caught(saveHandoverTemplate(delivery, { productCode: "FIB", steps: [] }))).code,
    ).toBe("FORBIDDEN");
    await saveHandoverTemplate(admin, {
      productCode: "FIB",
      steps: [
        { label: "Survey the route", dueDays: 2 },
        { label: "Install", dueDays: 10 },
      ],
    });
    const err = await caught(
      saveHandoverTemplate(admin, { productCode: "NOPE", steps: [{ label: "x", dueDays: 1 }] }),
    );
    expect(err.fields?.productCode).toBe("Pick a product from the list.");
    const view = await listHandoverTemplates(admin);
    expect(view.templates.map((t) => [t.productCode, t.steps.length, t.saved])).toEqual([
      [null, 5, false],
      ["FIB", 2, true],
    ]);
  });
});

describe("a won deal", () => {
  it("gets one handover from its product's checklist, and the account moves to onboarding", async () => {
    await changeOpportunityStage(rep, dealId, { stage: "CLOSED_WON" });
    const h = await org.db.handover.findUniqueOrThrow({
      where: { opportunityId: dealId },
      include: { items: { orderBy: { position: "asc" } } },
    });
    expect(h).toMatchObject({ status: "OPEN", deliveryOwnerId: rep.id, accountId });
    expect(h.items.map((i) => [i.label, i.ownerId])).toEqual([
      ["Survey the route", rep.id],
      ["Install", rep.id],
    ]);
    const account = await org.db.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.lifecycle).toBe("ONBOARDING");
    expect(account.healthScore).toBe(0.9);
    expect(
      await org.db.auditLog.count({
        where: { entity: "Handover", entityId: h.id, action: "CREATE" },
      }),
    ).toBe(1);

    // Lost, then won again: still one handover.
    await changeOpportunityStage(rep, dealId, { stage: "CLOSED_LOST", lostReason: "Price" });
    await changeOpportunityStage(rep, dealId, { stage: "CLOSED_WON" });
    expect(await startHandover(org.db, dealId, null)).toBeNull();
    expect(await org.db.handover.count({ where: { opportunityId: dealId } })).toBe(1);
  });

  it("shows on the account with progress, days since the win and what the deal brings", async () => {
    const v = await getAccountHandovers(rep, accountId, new Date(Date.now() + 3 * 86_400_000));
    expect(v?.handovers).toHaveLength(1);
    const h = v!.handovers[0]!;
    expect(h).toMatchObject({
      dealName: `${TAG} Fibre link`,
      progress: { done: 0, total: 2 },
      daysSinceWin: 3,
    });
    expect(h.items[0]).toMatchObject({ label: "Survey the route", overdue: true });
    expect(h.items[1]).toMatchObject({ overdue: false });
    expect(v!.canEdit).toBe(true);
    expect((await getAccountHandovers(readonly, accountId))?.canEdit).toBe(false);
  });

  it("overdue steps are in My tasks and raise one insight for the account owner", async () => {
    const h = await org.db.handover.findUniqueOrThrow({
      where: { opportunityId: dealId },
      include: { items: true },
    });
    const survey = h.items.find((i) => i.label === "Survey the route")!;
    // Move it into the past, which also refreshes the insights.
    await updateStep(rep, survey.id, { ownerId: rep.id, dueAt: "2026-01-05" });
    const mine = await myHandoverSteps(rep);
    expect(mine[0]).toMatchObject({ label: "Survey the route", overdue: true, accountId });
    const insights = await org.db.insight.findMany({
      where: { type: "HANDOVER_OVERDUE", accountId },
    });
    expect(insights).toHaveLength(1);
    expect(insights[0]!.title).toBe(`${TAG} Kafue Foods: 1 handover step is overdue`);
  });

  it("naming a delivery owner hands them the open steps", async () => {
    const h = await org.db.handover.findUniqueOrThrow({ where: { opportunityId: dealId } });
    await setDeliveryOwner(rep, h.id, delivery.id);
    const items = await org.db.handoverItem.findMany({ where: { handoverId: h.id } });
    expect(items.every((i) => i.ownerId === delivery.id)).toBe(true);
    expect((await caught(setDeliveryOwner(rep, h.id, "nobody"))).fields?.deliveryOwnerId).toBe(
      "Pick someone from the list.",
    );
  });

  it("ticking every step goes live, the account becomes active, and won-to-live is measured", async () => {
    const h = await org.db.handover.findUniqueOrThrow({
      where: { opportunityId: dealId },
      include: { items: true },
    });
    const [first, second] = h.items.sort((a, b) => a.position - b.position);
    expect((await setStepDone(delivery, first!.id, true)).status).toBe("IN_PROGRESS");
    expect((await caught(setStepDone(readonly, second!.id, true))).code).toBe("FORBIDDEN");
    const live = new Date(h.wonAt.getTime() + 12 * 86_400_000);
    expect((await setStepDone(delivery, second!.id, true, live)).status).toBe("DONE");
    const after = await org.db.handover.findUniqueOrThrow({ where: { id: h.id } });
    expect(after.liveAt?.toISOString()).toBe(live.toISOString());
    const account = await org.db.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account).toMatchObject({ lifecycle: "ACTIVE", healthScore: 1 });
    expect(await org.db.insight.count({ where: { type: "HANDOVER_OVERDUE", accountId } })).toBe(0);
    expect(await wonToLive(admin)).toEqual({ medianDays: 12, live: 1, open: 0 });
    // Reopening a step takes it back to in progress; the account stays active.
    expect((await setStepDone(delivery, second!.id, false)).status).toBe("IN_PROGRESS");
    expect((await org.db.account.findUniqueOrThrow({ where: { id: accountId } })).lifecycle).toBe(
      "ACTIVE",
    );
  });
});
