import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn, signInWait } from "./helpers";

// E6-03: the sector drilldown opens from a row of the Vertical Sales Index and shows the
// sector's accounts, ARR trend, product mix, top opportunities and the whitespace matrix with
// owned and recommended products (TC-52); an account opens in Account 360.
const db = new PrismaClient();
const TAG = `e2e-sd-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;

/** An NGO account with colocation (so DRaaS is recommended at 55%) and one open deal. */
async function seed(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: {
      name: `${prefix} Clean Water Trust`,
      sector: "NGO",
      lifecycle: "ACTIVE",
      ownerId: admin.id,
    },
  });
  await db.subscription.create({
    data: {
      accountId: account.id,
      productCode: "COLO",
      annualValue: 150_000_00,
      startDate: new Date("2025-01-01T00:00:00Z"),
    },
  });
  const deal = await db.opportunity.create({
    data: {
      accountId: account.id,
      ownerId: admin.id,
      name: `${prefix} DR site`,
      amount: 2_000_000_000,
      weightedValue: 1_900_000_000, // the biggest in the sector, so it is in the top five
      stage: "NEGOTIATE",
      grade: "GOLD",
      score: 60,
      closeDate: new Date(Date.now() + 40 * 86_400_000),
    },
  });
  return { account, deal };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test("a VSI row opens the sector: summary, trend, mix, accounts, deals and whitespace", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "a");
  const { account } = await seed(prefix);
  await signIn(page);
  await page.goto("/forecast");
  await page
    .getByRole("table", { name: "Vertical Sales Index" })
    .getByRole("link", { name: "NGO", exact: true })
    .click();
  await expect(page).toHaveURL(/\/forecast\/vsi\/ngo$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "NGO" })).toBeVisible();

  const summary = page.getByTestId("sector-summary");
  for (const label of ["Rank", "ARR", "QoQ", "YoY", "Weighted pipeline", "Penetration"]) {
    await expect(summary).toContainText(label);
  }
  await expect(
    page.getByRole("region", { name: "ARR trend" }).getByTestId("arr-trend"),
  ).toBeVisible();
  const mix = page.getByRole("region", { name: "Product mix" });
  await expect(mix.getByRole("list", { name: "Product mix" })).toContainText("Colocation");

  // The sector's accounts and its biggest open deals.
  await expect(
    page
      .getByRole("region", { name: "Accounts" })
      .getByTestId("sector-account")
      .filter({ hasText: prefix }),
  ).toContainText("K150K");
  const deal = page
    .getByRole("region", { name: "Top opportunities" })
    .getByTestId("sector-deal")
    .filter({ hasText: prefix });
  await expect(deal).toContainText("Gold · 60");
  await expect(deal).toContainText("Negotiate");

  // TC-52: the whitespace matrix marks what the account has and what is recommended, with the
  // probability.
  const matrix = page.getByRole("table", { name: "Whitespace in NGO" });
  const row = matrix.getByTestId("whitespace-row").filter({ hasText: prefix });
  await expect(row.getByLabel("Has Colocation (rack)")).toBeVisible();
  await expect(row.getByLabel(/Disaster Recovery as a Service recommended, \d+%/)).toBeVisible();
  await expect(page.getByTestId("whitespace-total")).toContainText("Whitespace K");
  await expectNoHorizontalScroll(page);

  // Clicking an account opens Account 360.
  await page.getByTestId("sector-account").filter({ hasText: prefix }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts\\?open=${account.id}`), { timeout: 15_000 });
  await expect(page.getByRole("dialog", { name: `${prefix} Clean Water Trust` })).toBeVisible();
});

test("an unknown sector is a 404, and a sales rep gets 403", async ({ page }) => {
  await signIn(page);
  const missing = await page.goto("/forecast/vsi/crypto");
  expect(missing?.status()).toBe(404);

  await page.context().clearCookies();
  await signInAs(page, "mutale@compass.zm");
  const denied = await page.goto("/forecast/vsi/banking");
  expect(denied?.status()).toBe(403);
});
