import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E1-01: leads list + create/edit + status. Each run adds its own lead and removes it.
const db = new PrismaClient();
const TAG = `e2e-ld-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

test("adds a lead, finds it, and moves it to Qualified", async ({ page }, info) => {
  test.slow(); // add, validate, search, edit round trip
  const company = `${TAG} ${info.project.name} Kafue Valley Foods`;
  await signIn(page);
  await page.goto("/leads");
  await expect(page.getByRole("heading", { level: 1, name: "Leads" })).toBeVisible();

  await page.getByRole("button", { name: "Add lead" }).click();
  const drawer = page.getByRole("complementary", { name: "New lead" });
  await drawer.getByRole("button", { name: "Save lead" }).click();
  await expect(drawer.getByText("Enter the company name.")).toBeVisible();

  await drawer.getByLabel("Company").fill(company);
  await drawer.getByLabel("Contact name").fill("Ruth Phiri");
  await drawer.getByLabel("Email (optional)").fill("ruth@kafuevalley.example");
  await drawer.getByLabel("Source (optional)").fill("Website");
  await drawer.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByText("Lead added")).toBeVisible();

  await page.getByRole("searchbox", { name: "Search leads" }).fill(company);
  await expect(page).toHaveURL(/q=/);
  const name = page.locator("[data-lead-company]:visible", { hasText: company });
  await expect(name).toHaveCount(1);

  await name.click();
  const edit = page.getByRole("complementary", { name: company });
  await edit.getByRole("radio", { name: "Qualified", exact: true }).click();
  await edit.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByText("Lead saved")).toBeVisible();

  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("checkbox", { name: "Qualified", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/status=QUALIFIED/);
  await expect(page.locator("[data-lead-company]:visible", { hasText: company })).toHaveCount(1);
  await expectNoHorizontalScroll(page);
});

test("an empty search shows the no-results state", async ({ page }) => {
  // With no leads at all the page shows "No leads yet" instead, so make sure there is one.
  await db.lead.create({ data: { company: `${TAG} Placeholder Co`, contactName: "Pat Banda" } });
  await signIn(page);
  await page.goto(`/leads?q=${TAG}-nothing-matches`);
  await expect(page.getByRole("heading", { name: "No leads match" })).toBeVisible();
});
