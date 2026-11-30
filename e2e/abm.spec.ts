import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E3-03: the ABM tab at /accounts?tab=abm (and the /abm shortcut) lists only Tier 1 and Tier 2
// accounts with sector, tier, owner, ARR, engagement and open pipeline; sortable and searchable;
// a row opens the committee map and plan; only ADMIN, MANAGER and MARKETING may open it.
const db = new PrismaClient();
const TAG = `e2e-abm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const password = process.env.E2E_PASSWORD ?? "Compass!2026";

test.afterAll(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  await db.committeeMember.deleteMany({ where: { opportunity: { accountId: { in: ids } } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

async function seed(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const mk = (name: string, tier: "TIER1" | "TIER2" | "TIER3", engagementScore: number) =>
    db.account.create({
      data: {
        name: `${prefix} ${name}`,
        sector: "BANKING",
        tier,
        engagementScore,
        ownerId: admin.id,
      },
    });
  const bank = await mk("Kafue Bank", "TIER1", 80);
  await mk("Lusaka Mills", "TIER2", 20);
  await mk("Corner Shop", "TIER3", 50);
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: bank.id,
      ownerId: admin.id,
      amount: 1_000_000_00,
      stage: "NEGOTIATE",
      closeDate: new Date("2027-01-31"),
    },
  });
  const contact = await db.contact.create({
    data: {
      accountId: bank.id,
      firstName: "Ruth",
      lastName: "Phiri",
      title: "CFO",
      stance: "SUPPORTER",
    },
  });
  await db.committeeMember.create({
    data: { opportunityId: opp.id, contactId: contact.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  await db.accountPlan.create({
    data: {
      accountId: bank.id,
      objectives: "Grow colocation",
      strategy: "Land the CFO",
      playbook: [{ task: "Book a DC tour", done: false, dueDate: null }],
    },
  });
}

const prefixFor = (info: { project: { name: string }; repeatEachIndex: number; retry: number }) =>
  `${TAG}-${info.project.name}-${info.repeatEachIndex}${info.retry}`;

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 15_000 });
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

const names = (page: Page) =>
  page.getByRole("region", { name: "Strategic accounts" }).locator("[data-account-name]:visible");

test("lists only Tier 1 and 2 accounts, searchable and sortable", async ({ page }, info) => {
  const prefix = prefixFor(info);
  await seed(prefix);
  await signIn(page);
  await page.goto(`/accounts?tab=abm&q=${encodeURIComponent(prefix)}`);

  await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ABM" })).toHaveAttribute("aria-current", "page");
  await expect(names(page)).toHaveText([`${prefix} Kafue Bank`, `${prefix} Lusaka Mills`]);
  await expect(page.getByText(`${prefix} Corner Shop`)).toHaveCount(0);

  if (!isPhone(page)) {
    for (const header of ["Sector", "Tier", "Owner", "ARR", "Engagement", "Open pipeline"]) {
      await expect(page.getByRole("columnheader", { name: header, exact: true })).toBeVisible();
    }
    const engagement = page.getByRole("columnheader", { name: "Engagement", exact: true });
    await expect(async () => {
      await engagement.getByRole("button").click();
      await expect(page).toHaveURL(/sort=-engagement/, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(names(page)).toHaveText([`${prefix} Kafue Bank`, `${prefix} Lusaka Mills`]);
    await engagement.getByRole("button").click();
    await expect(page).toHaveURL(/sort=engagement/);
    await expect(engagement).toHaveAttribute("aria-sort", "ascending");
    await expect(names(page)).toHaveText([`${prefix} Lusaka Mills`, `${prefix} Kafue Bank`]);
  }

  await page.getByRole("searchbox", { name: "Search strategic accounts" }).fill(`${prefix} mills`);
  await expect(names(page)).toHaveText([`${prefix} Lusaka Mills`]);
  await expectNoHorizontalScroll(page);
});

test("a row opens the committee map and the account plan in the drawer", async ({ page }, info) => {
  const prefix = prefixFor(info);
  await seed(prefix);
  await signIn(page);
  await page.goto(`/accounts?tab=abm&q=${encodeURIComponent(prefix)}`);
  const name = `${prefix} Kafue Bank`;
  await expect(async () => {
    await names(page).filter({ hasText: name }).click();
    await expect(page).toHaveURL(/open=/, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const drawer = page.getByRole("complementary", { name });
  await expect(drawer.getByRole("heading", { name })).toBeVisible();
  await expect(drawer.getByText(`${prefix} Racks`)).toBeVisible();
  const map = drawer.getByTestId("committee-map");
  await expect(map.getByText("Ruth Phiri")).toBeVisible();
  await expect(map.getByRole("region", { name: "Economic buyer column" })).toContainText(
    "Ruth Phiri",
  );
  await expect(drawer.getByText("Grow colocation")).toBeVisible();
  await expect(drawer.getByText("Book a DC tour")).toBeVisible();
});

test("/abm opens the ABM tab for marketing", async ({ page }) => {
  await signInAs(page, "thandiwe@compass.zm");
  const response = await page.goto("/abm");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/accounts\?tab=abm/);
  await expect(page.getByRole("link", { name: "ABM" })).toHaveAttribute("aria-current", "page");
});

for (const email of ["mutale@compass.zm", "legal@compass.zm"]) {
  test(`${email} gets 403 on the ABM tab and no ABM link`, async ({ page }) => {
    await signInAs(page, email);
    const response = await page.goto("/accounts?tab=abm");
    expect(response?.status()).toBe(403);
    await expect(
      page.getByRole("heading", { level: 1, name: "You don't have access" }),
    ).toBeVisible();

    const viaShortcut = await page.goto("/abm");
    expect(viaShortcut?.status()).toBe(403);

    await page.goto("/accounts");
    await expect(page.getByRole("link", { name: "ABM" })).toHaveCount(0);
  });
}
