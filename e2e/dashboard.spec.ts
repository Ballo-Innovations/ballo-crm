import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn, signInWait } from "./helpers";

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
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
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

// E6-04
test("top accounts link to Account 360 and the tour chart explains itself", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  const top = page.getByRole("region", { name: "Top accounts" });
  const rows = top.getByTestId("top-account");
  // Wait for the list before counting it: a count taken at once can be zero.
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThanOrEqual(1);
  expect(await rows.count()).toBeLessThanOrEqual(10);
  // Highest ARR first: the first row's account has the biggest active subscription total.
  const biggest = await db.subscription.groupBy({
    by: ["accountId"],
    where: { active: true },
    _sum: { annualValue: true },
    orderBy: { _sum: { annualValue: "desc" } },
    take: 1,
  });
  await expect(rows.first()).toContainText(compact(biggest[0]!._sum.annualValue ?? 0));

  const chart = page.getByRole("region", { name: "Data-centre tours and win rate" });
  await expect(chart).toContainText("Share of closed deals that were won (%)");
  // With closed deals there are two bars and a "what this means" line; without, a clear note.
  if (await chart.getByTestId("tour-with").count()) {
    await expect(chart.getByTestId("tour-with")).toContainText("Toured the data centre");
    await expect(chart.getByTestId("tour-without")).toContainText("No tour");
    await expect(chart.getByTestId("tour-meaning")).toContainText("What this means");
    await expect(chart.getByTestId("tour-with")).toHaveAttribute(
      "title",
      /won and \d+ lost of \d+ closed deals/,
    );
  } else {
    await expect(chart.getByText("No deals have closed yet.")).toBeVisible();
  }
  await expectNoHorizontalScroll(page);

  const name = (await rows.first().locator("span.font-semibold").first().innerText()).trim();
  await rows.first().click();
  await expect(page).toHaveURL(/\/accounts\?open=/, { timeout: 15_000 });
  await expect(page.getByRole("dialog", { name })).toBeVisible();
});
