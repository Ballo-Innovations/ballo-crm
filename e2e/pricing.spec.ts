import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// E15-03: an admin adds a quantity tier to a product and sees the worked example price a line.
const TAG = `E2EPR${Date.now().toString(36)}`.toUpperCase();

test.afterAll(async () => {
  const rules = await db.priceRule.findMany({
    where: { productCode: { startsWith: TAG } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({ where: { entityId: { in: rules.map((r) => r.id) } } });
  await db.priceRule.deleteMany({ where: { productCode: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

test("an admin adds a tier and the worked example prices with it", async ({ page }, info) => {
  test.slow();
  const code = `${TAG}${info.project.name === "desktop" ? "D" : "M"}${info.retry}`.slice(0, 20);
  await db.product.create({
    data: { code, name: `Fibre ${code}`, category: "Connectivity", listPrice: 12_000_000 },
  });

  await signIn(page);
  await page.goto(`/settings?tab=products&open=${code}`);
  const drawer = page.getByRole("dialog", { name: `Fibre ${code}` });
  const pricing = drawer.getByRole("region", { name: "Pricing" });
  await expect(
    pricing.getByText("List price K120,000 a unit a year.", { exact: false }),
  ).toBeVisible({
    timeout: 20_000,
  });
  const example = pricing.getByRole("group", { name: "Worked example" });
  await example.getByLabel("Units").fill("5");
  await expect(example.locator("[data-example-total]")).toHaveText("K600,000");

  await pricing.getByRole("button", { name: "Add quantity tiers" }).click();
  const form = pricing.getByRole("form", { name: "Pricing rule" });
  // Two tiers from the same quantity are refused.
  await form.getByLabel("Unit price, kwacha (tier 1)").fill("120000");
  await form.getByRole("button", { name: "Add tier" }).click();
  await form.getByLabel("From units (tier 2)").fill("1");
  await form.getByLabel("Unit price, kwacha (tier 2)").fill("108000");
  await form.getByRole("button", { name: "Save rule" }).click();
  await expect(form.getByText("Two tiers start at the same quantity.")).toBeVisible();
  expect(await db.priceRule.count({ where: { productCode: code } })).toBe(0);

  // The example follows the draft before it is saved.
  await form.getByLabel("From units (tier 2)").fill("5");
  await expect(example.locator("[data-example-total]")).toHaveText("K540,000");
  await expect(example.getByText("5+ units at the tier price")).toBeVisible();
  await form.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Pricing rule saved")).toBeVisible();
  await expect(pricing.getByText("1+ at K120,000, 5+ at K108,000")).toBeVisible();
  const rule = await db.priceRule.findFirstOrThrow({ where: { productCode: code } });
  expect(rule).toMatchObject({ kind: "TIER", active: true });
  await expectNoHorizontalScroll(page);
});
