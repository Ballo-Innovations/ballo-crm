import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn, signInWait } from "./helpers";
import { db } from "./db";

// E16-07: a manager or admin reads the calibration report on Intelligence for a date range; a
// grade with fewer than 20 closed deals says it is too few to judge; an empty range says so; a
// rep does not see the report.
const TAG = `E2ECAL${Date.now().toString(36)}`.toUpperCase();
const password = process.env.E2E_PASSWORD ?? "Compass!2026";
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

async function signInAs(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test.afterAll(async () => {
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

test("the report reads a date range, says too few, and is hidden from reps", async ({
  page,
}, info) => {
  test.slow();
  // Two closed Gold deals in a month nothing else closes in (each project its own month).
  const month = info.project.name === "desktop" ? "2031-01" : "2031-02";
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} Co`, sector: "RETAIL", ownerId: owner.id },
  });
  for (const [i, stage] of (["CLOSED_WON", "CLOSED_LOST"] as const).entries()) {
    await db.opportunity.create({
      data: {
        name: `${TAG} ${suffix(info)} ${i}`,
        accountId: account.id,
        ownerId: owner.id,
        amount: 100,
        stage,
        closeDate: new Date(`${month}-15T00:00:00Z`),
        productCodes: [],
        scoreHistory: { create: { score: 62, grade: "GOLD" } },
      },
    });
  }

  await signIn(page);
  await page.goto("/intelligence");
  const report = page.locator("[data-calibration]");
  await expect(report.getByRole("heading", { name: "Score calibration" })).toBeVisible();
  await report.getByLabel("From").fill(`${month}-01`);
  await report.getByLabel("To").fill(`${month}-28`);
  await report.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(new RegExp(`calfrom=${month}-01`));
  await expect(report.locator("[data-calibration-count]")).toContainText("2 closed deals");
  const gold = report.locator('[data-grade="Gold"]');
  await expect(gold).toContainText("2");
  await expect(gold.locator("[data-too-few]")).toHaveText("Too few to judge");
  await expectNoHorizontalScroll(page);

  // An empty range says so.
  await page.goto("/intelligence?calfrom=2032-05-01&calto=2032-05-31");
  await expect(page.locator("[data-calibration-empty]")).toHaveText(
    "No scored deals closed in this range.",
  );

  // A rep does not see the report.
  await signInAs(page, "mutale@compass.zm");
  await page.goto("/intelligence");
  await expect(page.getByRole("heading", { name: "Intelligence", level: 1 })).toBeVisible();
  await expect(page.locator("[data-calibration]")).toHaveCount(0);
});
