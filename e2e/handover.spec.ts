import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E19-04: winning a deal starts its handover; the account shows the steps and moves to
// Onboarding; ticking every step takes it live and the account to Active.
const TAG = `E2EHO${Date.now().toString(36)}`.toUpperCase();

test.afterAll(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  await db.handover.deleteMany({ where: { accountId: { in: ids } } });
  await db.insight.deleteMany({ where: { accountId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("a won deal's handover goes from the win to live", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}`;
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: {
      name: `${prefix} Kafue Foods`,
      sector: "RETAIL",
      ownerId: owner.id,
      lifecycle: "PROSPECT",
    },
  });
  const deal = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: owner.id,
      amount: 100_000_00,
      stage: "NEGOTIATE",
      closeDate: new Date("2031-06-30"),
      productCodes: [],
    },
  });

  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${deal.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Racks` });
  await drawer.getByRole("button", { name: "Mark as won" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Mark as won" }).click();
  await expect
    .poll(async () => db.handover.count({ where: { opportunityId: deal.id } }), { timeout: 15_000 })
    .toBe(1);

  await page.goto(`/accounts?open=${account.id}`);
  const card = page.locator(`[data-handover="${prefix} Racks"]`);
  await expect(card).toHaveAttribute("data-handover-status", "OPEN");
  await expect(card.locator("[data-handover-progress]")).toHaveText("0 of 5 steps");
  await expect(card.locator("[data-handover-days]")).toContainText("Won 0 days ago");
  await expect(page.getByText("Onboarding", { exact: true }).first()).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Tick every step.
  const steps = card.locator("[data-step]");
  const count = await steps.count();
  for (let i = 0; i < count; i++) {
    await steps.nth(i).getByRole("checkbox").check();
    await expect(card.locator("[data-handover-progress]")).toHaveText(`${i + 1} of ${count} steps`);
  }
  await expect(card).toHaveAttribute("data-handover-status", "DONE");
  await expect(card.locator("[data-handover-days]")).toContainText("Live 0 days after the win");
  await expect
    .poll(async () => (await db.account.findUniqueOrThrow({ where: { id: account.id } })).lifecycle)
    .toBe("ACTIVE");
});
