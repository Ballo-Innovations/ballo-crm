import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn, signInWait } from "./helpers";
import { db } from "./db";

// E15-02: an admin writes a product sheet from its Not written yet state, a rep reads it, and the
// sheets are searchable. Runs at desktop and 390px.
const TAG = `E2EKB${Date.now().toString(36)}`.toUpperCase();
const password = process.env.E2E_PASSWORD ?? "Compass!2026";

async function signInAs(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test.afterAll(async () => {
  await db.auditLog.deleteMany({ where: { entityId: { startsWith: TAG } } });
  await db.productFaq.deleteMany({ where: { productCode: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

test("an admin writes a sheet, a rep reads it, and search finds it", async ({ page }, info) => {
  test.slow();
  const code = `${TAG}${info.project.name === "desktop" ? "D" : "M"}${info.retry}`.slice(0, 20);
  const word = `zebrafish${code.toLowerCase().slice(-6)}`;
  await db.product.create({
    data: { code, name: `Edge Router ${code}`, category: "Connectivity", listPrice: 1_200_000 },
  });

  await signIn(page);
  await page.goto(`/products?open=${code}`);
  const drawer = page.getByRole("dialog", { name: `Edge Router ${code}` });
  await expect(drawer.locator("[data-sheet-completeness]")).toHaveText("Not written yet", {
    timeout: 20_000,
  });
  await expect(drawer.getByText("Not written yet").nth(1)).toBeVisible();
  await expectNoHorizontalScroll(page);

  await drawer.getByRole("button", { name: "Write this sheet" }).click();
  const form = drawer.getByRole("form", { name: "Edit product sheet" });
  await form.getByLabel("What it is").fill("A managed router at the customer's edge.");
  await form.getByLabel("Benefit 1").fill("Configured and watched for you");
  await form.getByLabel("Question 1").fill(`Does it support ${word}?`);
  await form.getByRole("button", { name: "Save sheet" }).click();
  await expect(form.getByText("Write the answer.")).toBeVisible();
  await form.getByLabel("Answer 1").fill("Yes, from the second firmware release.");
  await form.getByRole("button", { name: "Save sheet" }).click();
  await expect(page.getByText("Product sheet saved")).toBeVisible();
  await expect(drawer.locator("[data-sheet-completeness]")).toHaveText("3 of 8 sections written");
  await expect(drawer.getByText(/Last changed by .+ on /)).toBeVisible();

  // A rep reads it and cannot edit it.
  await signInAs(page, "mutale@compass.zm");
  await page.goto(`/products?open=${code}`);
  const read = page.getByRole("dialog", { name: `Edge Router ${code}` });
  await expect(read.getByText("A managed router at the customer's edge.")).toBeVisible({
    timeout: 20_000,
  });
  await expect(read.getByRole("button", { name: /Edit sheet|Write this sheet/ })).toHaveCount(0);
  await read.getByText(`Does it support ${word}?`).click();
  await expect(read.getByText("Yes, from the second firmware release.")).toBeVisible();

  // Search across every sheet finds it by its question.
  await page.goto("/products");
  await page.getByRole("searchbox", { name: "Search the sheets" }).fill(word);
  const hit = page.locator(`[data-search-hit="${code}"]`);
  await expect(hit).toContainText("Common questions");
  await page.getByRole("searchbox", { name: "Search the sheets" }).fill(`${word} nothingmatches`);
  await expect(page.getByText(/No sheet mentions/)).toBeVisible();
  await expectNoHorizontalScroll(page);
});
