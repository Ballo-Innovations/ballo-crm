import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll } from "./helpers";

// Pricing (SaaS, ADR-005): three plans in Zambian kwacha from src/lib/plans.ts, shown as a
// section on the landing page and in full on /pricing. Public: no sign-in needed.

const PLANS = [
  {
    id: "starter",
    name: "Starter",
    price: "K450",
    cta: "Start free trial",
    href: "/signup?plan=starter",
  },
  {
    id: "growth",
    name: "Growth",
    price: "K950",
    cta: "Start free trial",
    href: "/signup?plan=growth",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    price: "Talk to us",
    cta: "Talk to sales",
    href: "/enquiry",
  },
] as const;

for (const path of ["/#pricing", "/pricing"]) {
  test(`${path} shows the three plans with kwacha prices and where each button goes`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    for (const plan of PLANS) {
      const card = page.locator(`[data-plan="${plan.id}"]`);
      await expect(card.getByRole("heading", { level: 3, name: plan.name })).toBeVisible();
      await expect(card).toContainText(plan.price);
      await expect(card.getByRole("link", { name: plan.cta })).toHaveAttribute("href", plan.href);
    }
    await expect(page.locator('[data-plan="starter"]')).toContainText("per user, per month");
    await expect(page.locator('[data-plan="starter"]')).toContainText("Up to 5 users");
    await expect(page.locator('[data-plan="growth"]')).toContainText("Up to 25 users");
    await expect(page.locator('[data-plan="enterprise"]')).toContainText("Unlimited users");
    await expect(page.locator('[data-plan="starter"]')).toContainText(
      "14-day free trial. No card needed.",
    );
  });
}

test("Growth is the recommended plan, marked in the lime signal", async ({ page }) => {
  await page.goto("/pricing");
  const tag = page.getByText("Recommended", { exact: true });
  await expect(tag).toHaveCount(1);
  await expect(page.locator('[data-plan="growth"]').getByText("Recommended")).toBeVisible();
  await expect(tag).toHaveCSS("background-color", "rgb(198, 242, 90)");
});

test("the landing page's pricing section links to the full comparison", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const section = page.locator("#pricing");
  await expect(section.getByRole("heading", { level: 2 })).toContainText("Priced in kwacha,");
  await section.getByRole("link", { name: "Compare every feature" }).click();
  await expect(page).toHaveURL(/\/pricing$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Simple pricing, in kwacha.");
});

test("/pricing is public and compares the plans feature by feature", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page).toHaveURL(/\/pricing$/);
  const table = page.getByRole("table", { name: "Features by plan" });
  for (const name of ["Starter", "Growth", "Enterprise"]) {
    await expect(table.getByRole("columnheader", { name })).toBeVisible();
  }
  const users = table.getByRole("row", { name: /^Users/ });
  await expect(users).toContainText("Up to 5");
  await expect(users).toContainText("Up to 25");
  await expect(users).toContainText("Unlimited");
  // API keys and webhooks: not on Starter, on the other two
  const api = table.getByRole("row", { name: /^API keys and webhooks/ });
  await expect(api.getByText("Not included")).toHaveCount(1);
  await expect(api.getByText("Included", { exact: true })).toHaveCount(2);
});

test("the questions open to their answers, including data separation", async ({ page }) => {
  await page.goto("/pricing");
  const question = page.getByText("Is our data separate from other companies?");
  await question.click();
  await expect(page.getByText("Every company works in its own organisation")).toBeVisible();
  await page.getByText("How are we billed?").click();
  await expect(page.getByText("In Zambian kwacha, per active user, per month.")).toBeVisible();
});

test("at 390px neither the pricing section nor the pricing page scrolls sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.locator("#pricing").scrollIntoViewIfNeeded();
  await expect(page.locator('[data-plan="growth"]')).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.goto("/pricing");
  await expect(page.locator('[data-plan="enterprise"]')).toBeVisible();
  await expectNoHorizontalScroll(page);
});
