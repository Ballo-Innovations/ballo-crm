import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { signIn, signInWait } from "./helpers";

// E8-01: Settings, Users & Roles. Each run adds its own user and removes it afterwards.
const db = new PrismaClient();
const TAG = `e2e-us-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "first-password-1";

test.afterAll(async () => {
  const ids = (
    await db.user.findMany({ where: { email: { startsWith: TAG } }, select: { id: true } })
  ).map((u) => u.id);
  await db.auditLog.deleteMany({ where: { entity: "User", entityId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

async function signInWith(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("an admin adds a user, changes the role and deactivates them; they cannot sign in", async ({
  page,
  browser,
}, info) => {
  test.slow(); // add, change, deactivate, and two sign-ins in other tabs
  const email = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}@test.local`;
  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.locator("[data-user-name]:visible").first()).toBeVisible();

  await expect(async () => {
    await page.getByRole("button", { name: "Add user" }).first().click();
    await expect(page.getByRole("form", { name: "New user" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const form = page.getByRole("form", { name: "New user" });
  await form.getByRole("button", { name: "Add user" }).click();
  await expect(form.getByText("Enter the person's name.")).toBeVisible();
  await form.getByLabel("Name").fill("Lombe Tembo");
  await form.getByLabel("Work email").fill(email);
  await form.getByLabel("First password").fill(PASSWORD);
  await form.getByRole("button", { name: "Add user" }).click();
  await expect(page.getByText("User added", { exact: true })).toBeVisible();

  const row = page.locator("[data-user-name]:visible", { hasText: "Lombe Tembo" });
  await expect(row.first()).toBeVisible();
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  await page.goto(`/settings?open=${user.id}`);
  const drawer = page.getByRole("dialog", { name: "Lombe Tembo" });
  await drawer.getByRole("radio", { name: "Manager" }).click();
  await expect(page.getByText("Role changed to Manager", { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await db.user.findUniqueOrThrow({ where: { email } })).role)
    .toBe("MANAGER");

  // Before deactivating, the new user can sign in.
  const other = await browser.newPage();
  await signInWith(other, email, PASSWORD);
  await other.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
  await other.close();

  await drawer.getByRole("button", { name: "Deactivate" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("User deactivated", { exact: true })).toBeVisible();
  await expect
    .poll(async () => (await db.user.findUniqueOrThrow({ where: { email } })).active)
    .toBe(false);

  const again = await browser.newPage();
  await signInWith(again, email, PASSWORD);
  await expect(again.getByText("That email and password don't match. Try again.")).toBeVisible();
  await expect(again).toHaveURL(/\/login/);
  await again.close();
});

test("a sales rep gets 403 from the users page and the users API (TC-02)", async ({ page }) => {
  await signInWith(page, "bwalya@compass.zm", "Compass!2026");
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
  const res = await page.goto("/settings");
  expect(res?.status()).toBe(403);
  const api = await page.request.get("/api/v1/admin/users");
  expect(api.status()).toBe(403);
  expect((await api.json()).error.code).toBe("FORBIDDEN");
});
