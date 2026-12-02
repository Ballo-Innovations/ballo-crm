import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E3-03: the ABM tab at /accounts?tab=abm (and the /abm shortcut) lists only Tier 1 and Tier 2
// accounts with sector, tier, owner, ARR, engagement and open pipeline; sortable and searchable;
// a row opens the committee map and plan; only ADMIN, MANAGER and MARKETING may open it.
//
// Specs run in parallel and other specs count every account (accounts.spec.ts), so the list
// test reads the seeded accounts only, and the drawer test removes what it creates as soon as
// it is done.
const db = new PrismaClient();
const TAG = `e2e-abm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const password = process.env.E2E_PASSWORD ?? "Compass!2026";

async function removeAccounts(prefix: string) {
  const ids = (
    await db.account.findMany({ where: { name: { startsWith: prefix } }, select: { id: true } })
  ).map((a) => a.id);
  if (!ids.length) return;
  await db.committeeMember.deleteMany({ where: { opportunity: { accountId: { in: ids } } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
}

test.afterAll(async () => {
  await removeAccounts(TAG);
  await db.$disconnect();
});

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

const names = (page: Page) =>
  page.getByRole("region", { name: "Strategic accounts" }).locator("[data-account-name]:visible");

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 15_000 });
}

test("lists strategic accounts with their columns, searchable and sortable", async ({ page }) => {
  await signIn(page);
  // Seed v0: Zambezi Commercial Bank (K570,000 ARR) and ZedMobile (K510,000) are the Tier 1
  // accounts in Lusaka.
  await page.goto("/accounts?tab=abm&q=Lusaka");

  await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
  await expect(page.getByRole("link", { name: "ABM" })).toHaveAttribute("aria-current", "page");
  await expect(names(page)).toHaveText(["Zambezi Commercial Bank", "ZedMobile"]);

  if (!isPhone(page)) {
    for (const header of ["Sector", "Tier", "Owner", "ARR", "Engagement", "Open pipeline"]) {
      await expect(page.getByRole("columnheader", { name: header, exact: true })).toBeVisible();
    }
    const header = page.getByRole("columnheader", { name: "Account", exact: true });
    await expect(async () => {
      await header.getByRole("button").click();
      await expect(page).toHaveURL(/sort=name/, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await expect(names(page)).toHaveText(["Zambezi Commercial Bank", "ZedMobile"]);
    await header.getByRole("button").click();
    await expect(page).toHaveURL(/sort=-name/);
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect(names(page)).toHaveText(["ZedMobile", "Zambezi Commercial Bank"]);
  }

  await page.getByRole("searchbox", { name: "Search strategic accounts" }).fill("kitwe");
  await expect(page).toHaveURL(/q=kitwe/);
  await expect(names(page)).toHaveText(["MegaMart Zambia"]);
  await expectNoHorizontalScroll(page);
});

test("only Tier 1 and 2 are listed; a row opens the committee map and the account plan", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}-${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  try {
    const bank = await db.account.create({
      data: { name: `${prefix} Kafue Bank`, sector: "BANKING", tier: "TIER1", ownerId: admin.id },
    });
    await db.account.create({
      data: { name: `${prefix} Corner Shop`, sector: "RETAIL", tier: "TIER3", ownerId: admin.id },
    });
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

    await signIn(page);
    await page.goto(`/accounts?tab=abm&q=${encodeURIComponent(prefix)}`);
    const name = `${prefix} Kafue Bank`;
    await expect(names(page)).toHaveText([name]);

    await expect(async () => {
      await names(page).filter({ hasText: name }).click();
      await expect(page).toHaveURL(/open=/, { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    const drawer = page.getByRole("dialog", { name });
    await expect(drawer.getByRole("heading", { name })).toBeVisible();
    await expect(drawer.getByText(`${prefix} Racks`)).toBeVisible();
    const map = drawer.getByTestId("committee-map");
    await expect(map.getByRole("region", { name: "Economic buyer column" })).toContainText(
      "Ruth Phiri",
    );
    await expect(drawer.getByText("Grow colocation")).toBeVisible();
    await expect(drawer.getByText("Book a DC tour")).toBeVisible();
  } finally {
    await removeAccounts(prefix);
  }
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

// E3-05: playbook tasks generated from the gaps in a deal's grade.
test("Generate from deal gaps adds the deal's next best actions to the playbook, once", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}-gaps${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  try {
    const bank = await db.account.create({
      data: { name: `${prefix} Kafue Bank`, sector: "BANKING", tier: "TIER1", ownerId: admin.id },
    });
    await db.opportunity.create({
      data: {
        name: `${prefix} Racks`,
        accountId: bank.id,
        ownerId: admin.id,
        amount: 1_000_000_00,
        stage: "NEGOTIATE",
        closeDate: new Date(Date.now() + 40 * 86_400_000),
      },
    });
    await signIn(page);
    await page.goto(`/accounts?tab=abm&q=${encodeURIComponent(prefix)}&open=${bank.id}`);
    const name = `${prefix} Kafue Bank`;
    const drawer = page.getByRole("dialog", { name });
    await expect(drawer.getByText("No account plan yet.")).toBeVisible();

    // The deal has nobody on its committee and no confirmed budget, so those are its gaps.
    await drawer.getByRole("button", { name: "Generate from deal gaps" }).click();
    await expect(page.getByText(/\d+ tasks added to the playbook/)).toBeVisible({
      timeout: 20_000,
    });
    await expect(drawer.getByText(`Identify the economic buyer (${prefix} Racks)`)).toBeVisible();
    await expect(drawer.getByText(`Add a technical stakeholder (${prefix} Racks)`)).toBeVisible();
    await expect(drawer.getByText(`Confirm budget owner (${prefix} Racks)`)).toBeVisible();
    await expectNoHorizontalScroll(page);

    // The tasks are stored, and generating again adds nothing.
    await page.reload();
    await expect(
      page.getByRole("dialog", { name }).getByText(`Confirm budget owner (${prefix} Racks)`),
    ).toHaveCount(1);
    await page
      .getByRole("dialog", { name })
      .getByRole("button", { name: "Generate from deal gaps" })
      .click();
    await expect(page.getByText("The playbook already covers every gap")).toBeVisible({
      timeout: 20_000,
    });
    await expect(
      page.getByRole("dialog", { name }).getByText(`Confirm budget owner (${prefix} Racks)`),
    ).toHaveCount(1);
  } finally {
    await db.accountPlan.deleteMany({ where: { account: { name: { startsWith: prefix } } } });
    await removeAccounts(prefix);
  }
});
