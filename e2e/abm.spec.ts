import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn, signInWait, waitForHydration } from "./helpers";
import { db, withRole } from "./db";

// E3-03: the ABM tab at /accounts?tab=abm (and the /abm shortcut) lists only Tier 1 and Tier 2
// accounts with sector, tier, owner, ARR, engagement and open pipeline; sortable and searchable;
// a row opens the committee map and plan; only ADMIN, MANAGER and MARKETING may open it.
//
// Specs run in parallel and other specs count every account (accounts.spec.ts), so the list
// test reads the seeded accounts only, and the drawer test removes what it creates as soon as
// it is done.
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
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test("lists strategic accounts with their columns, searchable and sortable", async ({ page }) => {
  await signIn(page);
  // Seed v0: Zambezi Commercial Bank (K570,000 ARR) and ZedMobile (K510,000) are the Tier 1
  // accounts in Lusaka.
  await page.goto("/accounts?tab=abm&q=Lusaka");

  await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Key accounts" })).toHaveAttribute("aria-current", "page");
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
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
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

    // One click, once the row is hydrated; then wait for the URL. A retried click could land
    // while the first one's navigation is still on its way and close the drawer it opened.
    const row = names(page).filter({ hasText: name });
    await waitForHydration(row);
    await row.click();
    await expect(page).toHaveURL(/open=/, { timeout: 20_000 });
    const drawer = page.getByRole("dialog", { name });
    await expect(drawer.getByRole("heading", { name })).toBeVisible();
    await expect(drawer.getByText(`${prefix} Racks`)).toBeVisible();
    const map = drawer.getByTestId("committee-map");
    await expect(map.getByRole("region", { name: "Economic buyer column" })).toContainText(
      "Ruth Phiri",
    );
    await expect(drawer.getByText("Grow colocation")).toBeVisible();
    await expect(drawer.getByText("Book a DC tour")).toBeVisible();
    // The plan comes before the committee maps, so it is reachable without scrolling past them.
    const plan = await drawer.getByRole("heading", { name: "Account plan" }).boundingBox();
    const committee = await drawer.getByRole("heading", { name: "Buying committee" }).boundingBox();
    expect(plan!.y).toBeLessThan(committee!.y);
  } finally {
    await removeAccounts(prefix);
  }
});

test("/abm opens the ABM tab for marketing", async ({ page }) => {
  await signInAs(page, "thandiwe@compass.zm");
  const response = await page.goto("/abm");
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/accounts\?tab=abm/);
  await expect(page.getByRole("link", { name: "Key accounts" })).toHaveAttribute("aria-current", "page");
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
    await expect(page.getByRole("link", { name: "Key accounts" })).toHaveCount(0);
  });
}

// E3-05: playbook tasks generated from the gaps in a deal's grade.
test("Generate from deal gaps adds the deal's next best actions to the playbook, once", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}-gaps${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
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
    // The new plan's text is left empty with a hint, never filled with a saved placeholder.
    await expect(drawer.getByText("Not set yet.")).toHaveCount(0);
    await expect(drawer.getByText("Not written yet. Use Edit plan to add it.")).toHaveCount(2);
    const saved = await db.accountPlan.findUniqueOrThrow({ where: { accountId: bank.id } });
    expect(saved).toMatchObject({ objectives: "", strategy: "" });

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

// E3-04: the account plan editor saves objectives, strategy and playbook tasks; ticking a task
// saves at once and survives a reload.
test("edits the account plan and ticks playbook tasks that persist", async ({ page }, info) => {
  test.slow(); // edit, save, tick, reload round trips
  const prefix = `${TAG}-${info.project.name}-plan${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  try {
    const bank = await db.account.create({
      data: { name: `${prefix} Kafue Bank`, sector: "BANKING", tier: "TIER1", ownerId: admin.id },
    });
    await signIn(page);
    await page.goto(`/accounts?tab=abm&q=${encodeURIComponent(prefix)}&open=${bank.id}`);
    const name = `${prefix} Kafue Bank`;
    const drawer = page.getByRole("dialog", { name });
    await expect(drawer.getByText(/No account plan yet/)).toBeVisible();

    // Write the plan; a blank strategy is a field error, not a save.
    await drawer.getByRole("button", { name: "Write plan" }).click();
    const form = drawer.getByRole("form", { name: "Edit account plan" });
    await form.getByLabel("Objectives").fill("Grow colocation to 4 racks");
    await form.getByRole("button", { name: "Add task" }).click();
    await form.getByLabel("Task 1", { exact: true }).fill("Book a DC tour");
    await form.getByLabel("Task 1 due date").fill("2027-01-15");
    await form.getByRole("button", { name: "Add task" }).click();
    await form.getByLabel("Task 2", { exact: true }).fill("Send the DRaaS proposal");
    await form.getByRole("button", { name: "Save plan" }).click();
    await expect(form.getByText("Write the strategy.")).toBeVisible();

    await form.getByLabel("Strategy").fill("Lead with the Tier III tour");
    await form.getByRole("button", { name: "Save plan" }).click();
    await expect(page.getByText("Account plan saved")).toBeVisible({ timeout: 20_000 });
    await expect(drawer.getByText("Grow colocation to 4 racks")).toBeVisible();
    await expect(drawer.getByText("0 of 2 done")).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Tick a task: it shows at once and is stored.
    await drawer.getByRole("checkbox", { name: "Send the DRaaS proposal" }).click();
    await expect(drawer.getByText("1 of 2 done")).toBeVisible();
    await expect
      .poll(async () => {
        const plan = await db.accountPlan.findUnique({ where: { accountId: bank.id } });
        return (plan?.playbook as { done: boolean }[] | undefined)?.map((t) => t.done);
      })
      .toEqual([false, true]);

    await page.reload();
    const after = page.getByRole("dialog", { name });
    await expect(after.getByRole("checkbox", { name: "Send the DRaaS proposal" })).toBeChecked();
    await expect(after.getByRole("checkbox", { name: "Book a DC tour" })).not.toBeChecked();
    await expect(after.getByText("Lead with the Tier III tour")).toBeVisible();

    // Edit again: remove a task.
    await after.getByRole("button", { name: "Edit plan" }).click();
    await after.getByRole("button", { name: "Remove task 1" }).click();
    await after.getByRole("button", { name: "Save plan" }).click();
    await expect(after.getByText("1 of 1 done")).toBeVisible({ timeout: 20_000 });
    await expect(after.getByRole("checkbox", { name: "Book a DC tour" })).toHaveCount(0);
  } finally {
    await db.accountPlan.deleteMany({ where: { account: { name: { startsWith: prefix } } } });
    await removeAccounts(prefix);
  }
});

test("a tick that fails to save is rolled back with a message", async ({ page }, info) => {
  const prefix = `${TAG}-${info.project.name}-tick${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  try {
    const bank = await db.account.create({
      data: { name: `${prefix} Kafue Bank`, sector: "BANKING", tier: "TIER1", ownerId: admin.id },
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
    await page.goto(`/accounts?tab=abm&q=${encodeURIComponent(prefix)}&open=${bank.id}`);
    const drawer = page.getByRole("dialog", { name: `${prefix} Kafue Bank` });
    const box = drawer.getByRole("checkbox", { name: "Book a DC tour" });
    await expect(box).not.toBeChecked();

    // Someone else rewrote the playbook since this drawer loaded.
    await db.accountPlan.update({
      where: { accountId: bank.id },
      data: { playbook: [{ task: "Call the CFO", done: false, dueDate: null }] },
    });
    await box.click();
    await expect(page.getByText(/The playbook changed since you opened it/)).toBeVisible({
      timeout: 20_000,
    });
    await expect(drawer.getByRole("checkbox", { name: "Call the CFO" })).not.toBeChecked({
      timeout: 20_000,
    });
  } finally {
    await db.accountPlan.deleteMany({ where: { account: { name: { startsWith: prefix } } } });
    await removeAccounts(prefix);
  }
});
