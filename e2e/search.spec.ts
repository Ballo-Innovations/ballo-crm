import { expect, test } from "@playwright/test";

import { signIn, signInWait } from "./helpers";

// E8-06: ⌘K search from any page; grouped results; keyboard; opens the record; row filters.

test("Ctrl+K finds an account and Enter opens it", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  const dialog = page.getByRole("dialog", { name: "Search and commands" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await dialog.getByRole("combobox").fill("Zambezi");
  const group = dialog.getByRole("group", { name: "Accounts" });
  await expect(group.getByRole("option", { name: /Zambezi Commercial Bank/ })).toBeVisible();
  await dialog.getByRole("combobox").press("ArrowDown");
  await dialog.getByRole("combobox").press("ArrowUp");
  await dialog.getByRole("combobox").press("Enter");
  await expect(page).toHaveURL(/\/accounts\?open=/);
  await expect(page.getByRole("dialog", { name: "Zambezi Commercial Bank" })).toBeVisible();
});

test("shows a no-results state", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  const dialog = page.getByRole("dialog", { name: "Search and commands" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await dialog.getByRole("combobox").fill("qqzzxxnothing");
  await expect(dialog.getByText(/No results for/)).toBeVisible();
});

test("a rep's search never returns another team's account", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Work email").fill("bwalya@compass.zm");
  await page.getByLabel("Password").fill("Compass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
  const mine = await (await page.request.get("/api/v1/accounts?pageSize=100")).json();
  const allowed = new Set(mine.data.map((a: { id: string }) => a.id));
  const res = await page.request.get("/api/v1/search?q=Zambia");
  expect(res.status()).toBe(200);
  const accounts = (await res.json()).data.filter((r: { group: string }) => r.group === "Accounts");
  for (const a of accounts) expect(allowed.has(a.id)).toBe(true);
  const other = await (await page.request.get("/api/v1/search?q=Konkola")).json();
  expect(
    other.data
      .filter((r: { group: string }) => r.group === "Accounts")
      .every((r: { id: string }) => allowed.has(r.id)),
  ).toBe(true);
});
