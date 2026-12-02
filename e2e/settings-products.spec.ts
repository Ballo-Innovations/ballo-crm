import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// Settings, Products (first-run audit): the catalogue came only from the seed, so a fresh
// workspace had no way to add what it sells. Each run adds its own product and removes it.
const TAG = `E2E${Date.now().toString(36).toUpperCase().slice(-5)}`;

test.afterAll(async () => {
  await db.auditLog.deleteMany({ where: { entity: "Product", entityId: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

test("an admin adds a product after fixing the form, then changes its price", async ({
  page,
}, info) => {
  const code = `${TAG}${info.project.name.startsWith("mobile") ? "M" : "D"}`;
  await signIn(page);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Products" }).click();
  await expect(page).toHaveURL(/tab=products/);

  await page.getByRole("button", { name: "Add product" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New product" });
  await dialog.getByRole("button", { name: "Add product" }).click();
  await expect(dialog.getByText("Enter the product name.")).toBeVisible();

  await dialog.getByLabel("Code").fill(code.toLowerCase());
  await dialog.getByLabel("Name").fill("Business Voice");
  await dialog.getByLabel("Category").fill("Connectivity");
  await dialog.getByLabel("List price, kwacha a year").fill("48,000");
  await expectNoHorizontalScroll(page);
  await dialog.getByRole("button", { name: "Add product" }).click();
  await expect(page.getByText("Product added")).toBeVisible();
  expect(
    await db.product.findFirst({ where: { organisationId: DEMO_ORG_ID, code } }),
  ).toMatchObject({
    name: "Business Voice",
    listPrice: 4_800_000,
  });

  await page.goto(`/settings?tab=products&open=${code}`);
  const edit = page.getByRole("dialog", { name: "Business Voice" });
  await expect(edit.getByLabel("Code")).toHaveCount(0);
  await edit.getByLabel("List price, kwacha a year").fill("50000");
  await edit.getByRole("button", { name: "Save product" }).click();
  await expect(page.getByText("Product saved")).toBeVisible();
  expect(
    (await db.product.findFirst({ where: { organisationId: DEMO_ORG_ID, code } }))?.listPrice,
  ).toBe(5_000_000);
});
