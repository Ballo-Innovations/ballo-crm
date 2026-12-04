import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E19-05: log a support case on an account, see the open count above the tabs and the hold on
// the recommendations, resolve it and see both lift; an account with no cases says so.
const TAG = `E2ECASE${Date.now().toString(36)}`.toUpperCase();
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

test.afterAll(async () => {
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

test("logs a case, holds the recommendations, resolves it, and shows the empty state", async ({
  page,
}, info) => {
  test.slow();
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} Kafue Foods`, sector: "RETAIL", ownerId: owner.id },
  });
  const quiet = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} Quiet Co`, sector: "RETAIL", ownerId: owner.id },
  });
  const subject = `${TAG} Site offline`;

  await signIn(page);
  await page.goto(`/accounts?open=${quiet.id}&section=cases`);
  await expect(page.locator("[data-cases-empty]")).toContainText("No support cases");

  await page.goto(`/accounts?open=${account.id}&section=cases`);
  await page.getByRole("button", { name: "Log a case" }).click();
  const form = page.getByRole("form", { name: "New case" });
  // An empty subject is refused by the form.
  await form.getByRole("button", { name: "Save case" }).click();
  await expect(form).toBeVisible();
  await form.getByLabel("Subject").fill(subject);
  await form.getByLabel("Severity").selectOption("CRITICAL");
  await form.getByRole("button", { name: "Save case" }).click();
  const item = page.locator(`[data-case="${subject}"]`);
  await expect(item).toHaveAttribute("data-case-status", "OPEN");
  await expect(page.locator("[data-open-cases]")).toContainText("1 critical");
  await expectNoHorizontalScroll(page);

  // The recommendations wait for the case.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByTestId("recommendation-card").first()).toBeVisible();
  await expect(page.locator("[data-recommendation-hold]").first()).toContainText("Hold: open case");
  await expect(page.locator("[data-recommendation-hold]").first()).toContainText(subject);

  // Resolving lifts the hold and the count.
  await page.getByRole("tab", { name: "Cases" }).click();
  await page.getByRole("button", { name: `Resolve: ${subject}` }).click();
  await expect(page.locator(`[data-case="${subject}"]`)).toHaveAttribute(
    "data-case-status",
    "RESOLVED",
  );
  await expect(page.locator("[data-open-cases]")).toHaveCount(0);
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByTestId("recommendation-card").first()).toBeVisible();
  await expect(page.locator("[data-recommendation-hold]")).toHaveCount(0);
});
