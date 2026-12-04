import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// E18-03: an admin adds a field to leads in Settings; it shows in the lead form, filters the
// list and can be a column; switched off, it leaves the form.
const TAG = `e2e-cf-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  await db.customFieldDef.deleteMany({ where: { label: { startsWith: TAG } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

test("add a field, fill it on a lead, filter by it, then switch it off", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}`;
  const label = `${prefix} Region`;
  const company = `${prefix} Kafue Foods`;

  await signIn(page);
  await page.goto("/settings?tab=fields");
  await expect(page.getByRole("link", { name: "Custom fields" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Add a field" }).click();
  const form = page.getByRole("form", { name: "New custom field" });
  await form.getByLabel("Name").fill(label);
  await form.getByLabel("Type").selectOption({ label: "Single choice" });
  await form.getByLabel("Choices, one per line").fill("Lusaka\nCopperbelt");
  await form.getByRole("button", { name: "Add field" }).click();
  await expect(page.getByText("Field added")).toBeVisible();
  const item = page.locator("[data-field]", { hasText: label });
  await expect(item).toHaveAttribute("data-field-active", "true");
  await expect(item.locator("[data-field-used]")).toHaveText("0 records have a value");
  await expectNoHorizontalScroll(page);

  await page.goto("/leads");
  await page.getByRole("button", { name: "Add lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New lead" });
  await drawer.getByLabel("Company").fill(company);
  await drawer.getByLabel("Contact name").fill("Mwila Banda");
  await drawer.getByLabel(`${label} (optional)`).selectOption("Copperbelt");
  await drawer.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByText("Lead added")).toBeVisible();
  await expect.poll(() => db.lead.count({ where: { company } })).toBe(1);
  const saved = await db.lead.findFirstOrThrow({ where: { company } });
  expect(Object.values(saved.customFields as object)).toEqual(["Copperbelt"]);

  // Filter by the field and show it as a column.
  await page.goto(`/leads?q=${encodeURIComponent(prefix)}`);
  // Other runs may hold a field with the same choices: pick within this field's group.
  const group = page.getByRole("group", { name: label });
  await page.getByRole("button", { name: /^Filters/ }).click();
  await group.getByRole("checkbox", { name: "Lusaka", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/cf\./);
  await expect(page.getByRole("heading", { name: "No leads match" })).toBeVisible();
  await page.getByRole("button", { name: /^Filters/ }).click();
  await group.getByRole("checkbox", { name: "Lusaka", exact: true }).click();
  await group.getByRole("checkbox", { name: "Copperbelt", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-lead-company]:visible", { hasText: company })).toHaveCount(1);
  await page.getByRole("button", { name: /^Columns/ }).click();
  await page.getByRole("checkbox", { name: label, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/cols=/);
  await expect(page.locator("[data-custom-cell]:visible").first()).toHaveText("Copperbelt");
  await expectNoHorizontalScroll(page);

  // Switched off: gone from the form, the value kept.
  await page.goto("/settings?tab=fields");
  await item.getByRole("button", { name: "Switch off" }).click();
  await expect(item).toHaveAttribute("data-field-active", "false");
  await page.goto("/leads");
  await page.getByRole("button", { name: "Add lead" }).click();
  await expect(
    page.getByRole("dialog", { name: "New lead" }).getByLabel(`${label} (optional)`),
  ).toHaveCount(0);
  const kept = await db.lead.findFirstOrThrow({ where: { company } });
  expect(Object.values(kept.customFields as object)).toEqual(["Copperbelt"]);
});
