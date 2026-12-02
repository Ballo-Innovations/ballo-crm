import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn, signInWait } from "./helpers";

// E6-02: the Vertical Sales Index table on Forecast and on the dashboard: every sector ranked
// by ARR, with growth, weighted pipeline, rank movement against last quarter and penetration.

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test("Forecast shows the index: eight sectors ranked, each with its movement", async ({ page }) => {
  await signIn(page);
  await page.goto("/forecast");
  await expect(page.getByRole("heading", { level: 1, name: "Forecast" })).toBeVisible();
  const table = page.getByRole("table", { name: "Vertical Sales Index" });
  for (const column of [
    "Rank",
    "Sector",
    "ARR",
    "QoQ",
    "YoY",
    "Weighted pipeline",
    "Penetration",
  ]) {
    await expect(table.getByRole("columnheader", { name: column, exact: true })).toBeVisible();
  }
  const rows = table.getByTestId("vsi-row");
  await expect(rows).toHaveCount(8);
  // Ranked 1 to 8, and every row says how its rank moved in words, not colour.
  for (let i = 0; i < 8; i++) {
    await expect(rows.nth(i).getByRole("cell").first()).toContainText(String(i + 1));
    await expect(rows.nth(i).getByTestId("vsi-movement")).toHaveText(
      /^(Up \d+|Down \d+|No change|New)$/,
    );
  }
  await expect(rows.filter({ hasText: "Banking" })).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Vertical Sales Index" })).toContainText(
    "change in rank since the start of this quarter",
  );
  // The monthly forecast sits under it.
  await expect(page.getByRole("region", { name: "Forecast by month" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("the dashboard carries the index and links to Forecast", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  const card = page.getByRole("region", { name: "Vertical Sales Index" });
  await expect(card.getByTestId("vsi-row")).toHaveCount(8);
  await card.getByRole("link", { name: "Open Forecast" }).click();
  await expect(page).toHaveURL(/\/forecast$/, { timeout: 15_000 });
});

test("a sales rep is told the index is for managers", async ({ page }) => {
  await signInAs(page, "mutale@compass.zm");
  await page.goto("/forecast");
  await expect(
    page.getByRole("heading", { name: "The sector index is for managers" }),
  ).toBeVisible();
  await expect(page.getByRole("table", { name: "Vertical Sales Index" })).toHaveCount(0);
});
