import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// Editing an account (first-run audit): nothing could change an account's details, so a fresh
// workspace could never make a strategic account for ABM. The spec adds its own account.
const db = new PrismaClient();
const TAG = `e2e-ae-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const ids = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.auditLog.deleteMany({ where: { entity: "Account", entityId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("an admin edits an account, making it Tier 1, after fixing a blank name", async ({
  page,
}, info) => {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const name = `${TAG} ${info.project.name} Chirundu Freight`;
  const account = await db.account.create({
    data: { name, sector: "MINING", ownerId: admin.id },
  });

  await signIn(page);
  await page.goto(`/accounts?open=${account.id}`);
  const dialog = page.getByRole("dialog", { name });
  await expect(dialog.getByText("Mining · Tier 3")).toBeVisible();

  await dialog.getByRole("button", { name: "Edit account" }).click();
  const form = dialog.getByRole("form", { name: "Edit account" });
  await form.getByLabel("Name").fill("");
  await form.getByRole("button", { name: "Save account" }).click();
  await expect(form.getByText("Enter the account name.")).toBeVisible();

  await form.getByLabel("Name").fill(`${name} Ltd`);
  await form.getByLabel("Sector").selectOption("RETAIL");
  await form.getByLabel("Tier").selectOption("TIER1");
  await form.getByLabel("City (optional)").fill("Chirundu");
  await expect(form.getByLabel("Owner")).toBeVisible();
  await expectNoHorizontalScroll(page);
  await form.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByText("Account saved")).toBeVisible();

  const saved = page.getByRole("dialog", { name: `${name} Ltd` });
  await expect(saved.getByText("Retail · Tier 1")).toBeVisible();
  await expect(saved.getByRole("button", { name: "Edit account" })).toBeVisible();
  const row = await db.account.findUniqueOrThrow({ where: { id: account.id } });
  expect(row).toMatchObject({ tier: "TIER1", sector: "RETAIL", city: "Chirundu" });
});
