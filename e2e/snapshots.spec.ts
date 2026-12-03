import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E17-04: with no snapshots the Forecast page says so (and gives no accuracy figure); a manager
// takes one, a deal is added, takes another, and What changed shows the deal behind the Added bar.
const TAG = `E2ESN${Date.now().toString(36)}`.toUpperCase();
const started = new Date();

test.afterAll(async () => {
  await db.forecastSnapshot.deleteMany({
    where: { organisationId: DEMO_ORG_ID, takenAt: { gte: started } },
  });
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

test("compare two snapshots and see the deal behind a bar", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}`;
  await db.forecastSnapshot.deleteMany({ where: { organisationId: DEMO_ORG_ID } });
  await signIn(page);
  await page.goto("/forecast");
  const section = page.locator("[data-snapshots]");
  await expect(section.locator("[data-snapshots-empty]")).toHaveText(/No snapshots yet/);
  await expect(section.locator('[data-accuracy="NO_SNAPSHOT"]')).toContainText(
    "no snapshot was taken at the start of that quarter",
  );

  const take = section.getByRole("button", { name: "Take snapshot now" });
  await take.click();
  await expect(section.locator("[data-snapshots-empty]")).toHaveText(/One snapshot so far/);

  const owner = await db.user.findUniqueOrThrow({ where: { email: "bwalya@compass.zm" } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: owner.id },
  });
  const today = new Date();
  await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: owner.id,
      amount: 250_000_00,
      stage: "PROPOSE",
      closeDate: new Date(
        Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 12),
      ),
      productCodes: [],
    },
  });

  await take.click();
  const added = section.locator('[data-bar="ADDED"]');
  await expect(added).toBeVisible();
  await expect(added).toHaveAttribute("data-bar-total", String(250_000_00));
  await added.locator("summary").click();
  await expect(added.locator(`[data-changed-deal="${prefix} Racks"]`)).toContainText("+K250K");
  await section.getByText("View as table").click();
  await expect(section.locator("[data-waterfall-table]")).toContainText("Added");
  await expectNoHorizontalScroll(page);
});
