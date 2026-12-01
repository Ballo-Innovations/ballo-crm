import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn } from "./helpers";

// E6-01: the executive dashboard shows the KPI strip and the monthly forecast; the figures
// equal sums computed straight from the database (TC-50); a sales rep does not get it.
const db = new PrismaClient();

test.afterAll(async () => {
  await db.$disconnect();
});

const compact = (ngwee: number) => {
  // Mirrors formatZMWCompact closely enough to find the figure on the page: K1.2M, K340K, K0.
  const k = ngwee / 100;
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (k >= 1_000_000) return `K${trim(k / 1_000_000)}M`;
  if (k >= 1_000) return `K${trim(k / 1_000)}K`;
  return `K${Math.round(k)}`;
};

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 15_000 });
}

test("the KPI strip shows ARR and weighted pipeline equal to the database sums (TC-50)", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // Other specs add and remove deals while this runs, so compare against a sum read at the
  // same moment and retry until the page and the database agree.
  await expect(async () => {
    await page.reload();
    const [arr, pipeline] = await Promise.all([
      db.subscription.aggregate({ where: { active: true }, _sum: { annualValue: true } }),
      db.opportunity.aggregate({
        where: { stage: { notIn: ["CLOSED_WON", "CLOSED_LOST"] } },
        _sum: { weightedValue: true },
      }),
    ]);
    await expect(page.getByTestId("kpi-arr")).toContainText(compact(arr._sum.annualValue ?? 0), {
      timeout: 3000,
    });
    await expect(page.getByTestId("kpi-pipeline")).toContainText(
      compact(pipeline._sum.weightedValue ?? 0),
      { timeout: 3000 },
    );
  }).toPass({ timeout: 45_000 });

  for (const [id, label] of [
    ["kpi-arr", "Total ARR"],
    ["kpi-pipeline", "Weighted pipeline"],
    ["kpi-forecast", "commit / best case"],
    ["kpi-winrate", "Win rate"],
    ["kpi-cycle", "Average deal cycle"],
  ] as const) {
    await expect(page.getByTestId(id)).toContainText(label);
  }
  await expectNoHorizontalScroll(page);
});

test("the forecast has a title, a legend, an explanation and a table view", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  const card = page.getByRole("region", { name: "Forecast by month" });
  await expect(card).toContainText("Kwacha a year, by expected close month");
  await expect(card).toContainText("commit is always part of it");
  const legend = card.getByRole("list", { name: "Legend" });
  for (const series of ["Closed", "Commit", "Best case"])
    await expect(legend).toContainText(series);

  await card.getByRole("button", { name: "View as table" }).click();
  // Either the table of twelve months, or the note that nothing closes in them yet.
  const table = card.getByRole("table", { name: "Forecast by month" });
  if (await table.count()) {
    await expect(table.getByRole("row")).toHaveCount(13);
    await expect(table.getByRole("columnheader", { name: "Best case" })).toBeVisible();
  } else {
    await expect(card.getByText("No deals close in these months yet.")).toBeVisible();
  }
  await expectNoHorizontalScroll(page);
});

test("a sales rep gets the way into their own work, not the executive figures", async ({
  page,
}) => {
  await signInAs(page, "mutale@compass.zm");
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: "Your day starts in the pipeline" }),
  ).toBeVisible();
  await expect(page.getByTestId("kpi-arr")).toHaveCount(0);
  await page.getByRole("link", { name: "Focus List" }).click();
  await expect(page).toHaveURL(/\/pipeline\/focus$/, { timeout: 15_000 });
});
