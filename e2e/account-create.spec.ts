import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// New account in Quick add: the form opens in the Accounts drawer, refuses a blank name and
// sector, then creates the account and opens it. The spec removes the accounts it makes.
const TAG = `e2e-ac-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const ids = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.auditLog.deleteMany({ where: { entity: "Account", entityId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("Quick add's New account creates an account after fixing a blank name and sector", async ({
  page,
}, info) => {
  const name = `${TAG} ${info.project.name} Mazabuka Agro`;
  await signIn(page);
  await page.goto("/accounts");

  await page.getByRole("button", { name: "Quick add" }).click();
  await page.getByRole("menuitem", { name: "New account" }).click();
  await expect(page).toHaveURL(/\/accounts\?open=new/);
  const form = page.getByRole("form", { name: "New account" });
  await expect(form).toBeVisible();

  // Nothing filled in: the name and sector are flagged and nothing is saved.
  await form.getByRole("button", { name: "Create account" }).click();
  await expect(form.getByText("Enter the account name.")).toBeVisible();
  await expect(form.getByText("Pick a sector from the list.")).toBeVisible();

  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Sector").selectOption("RETAIL");
  await form.getByLabel("Tier").selectOption("TIER2");
  await form.getByLabel("City (optional)").fill("Mazabuka");
  await expectNoHorizontalScroll(page);
  await form.getByRole("button", { name: "Create account" }).click();

  // It opens the new account in the drawer.
  await expect(page).toHaveURL(/\/accounts\?open=(?!new)/);
  await expect(page.getByRole("dialog", { name: name })).toBeVisible();
  const saved = await db.account.findFirstOrThrow({ where: { name } });
  expect(saved).toMatchObject({ sector: "RETAIL", tier: "TIER2", city: "Mazabuka" });
});
