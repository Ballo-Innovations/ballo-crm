import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E17-03: a manager sets a rep's target on the Forecast page and reads attainment, gap and
// status; a period with no target says "No target set". A far-off quarter keeps the figures to
// this spec's own deal.
const TAG = `E2ETG${Date.now().toString(36)}`.toUpperCase();
const PERIOD = "2033-Q2";

test.afterAll(async () => {
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.target.deleteMany({
    where: { organisationId: DEMO_ORG_ID, periodStart: new Date("2033-04-01T00:00:00Z") },
  });
  await db.$disconnect();
});

test("set a rep's target and read attainment on the Forecast page", async ({ page }, info) => {
  test.slow();
  const rep = await db.user.findUniqueOrThrow({ where: { email: "bwalya@compass.zm" } });
  await db.target.deleteMany({
    where: { userId: rep.id, periodStart: new Date("2033-04-01T00:00:00Z") },
  });
  const account = await db.account.create({
    data: { name: `${TAG}-${info.project.name} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
  });
  if ((await db.opportunity.count({ where: { name: { startsWith: TAG } } })) === 0) {
    await db.opportunity.create({
      data: {
        name: `${TAG} Racks`,
        accountId: account.id,
        ownerId: rep.id,
        amount: 400_000_00,
        stage: "CLOSED_WON",
        wonAt: new Date("2033-05-01"),
        closeDate: new Date("2033-05-15"),
        productCodes: [],
      },
    });
  }

  await signIn(page);
  await page.goto(`/forecast?tp=${PERIOD}`);
  const row = page.locator(`[data-target-row="${rep.name}"]`);
  await expect(row).toHaveAttribute("data-target-status", "NO_TARGET");
  await expect(row.locator('[data-col="target"]')).toHaveText("No target set");
  await expect(row.locator('[data-col="closed"]')).toHaveText("K400K");
  await expect(page.getByLabel("Period")).toHaveValue(PERIOD);
  await expectNoHorizontalScroll(page);

  await expect(async () => {
    await row.getByRole("button", { name: `Set target for ${rep.name}` }).click();
    await expect(page.getByRole("form", { name: `Target for ${rep.name}` })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  const form = page.getByRole("form", { name: `Target for ${rep.name}` });
  await form.getByLabel("Target in kwacha").fill("lots");
  await form.getByRole("button", { name: "Save target" }).click();
  await expect(form.getByRole("alert")).toContainText("Enter the target, like 250000.");

  await form.getByLabel("Target in kwacha").fill("1,000,000");
  await form.getByRole("button", { name: "Save target" }).click();
  await expect(row).toHaveAttribute("data-target-status", "BEHIND");
  await expect(row.locator('[data-col="target"]')).toHaveText("K1M");
  await expect(row.locator('[data-col="attainment"]')).toHaveText("40%");
  await expect(row.locator('[data-col="gap"]')).toHaveText("K600K");

  // Hitting it: a target at the closed value.
  await row.getByRole("button", { name: `Set target for ${rep.name}` }).click();
  await form.getByLabel("Target in kwacha").fill("400000");
  await form.getByRole("button", { name: "Save target" }).click();
  await expect(row).toHaveAttribute("data-target-status", "HIT");
  await expect(row.locator('[data-col="attainment"]')).toHaveText("100%");
  await expect(row.locator('[data-col="coverage"]')).toHaveText("-");
  await expectNoHorizontalScroll(page);
});
