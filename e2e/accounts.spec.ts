import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn, signInWait, waitForHydration } from "./helpers";

// E2-01: accounts list - paginated, sortable, search, sector/tier/lifecycle filters (seed v0).
const password = process.env.E2E_PASSWORD ?? "Compass!2026";

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

/** Account names in display order, from the table (desktop) or the cards (phone). */
async function accountNames(page: Page) {
  return page.locator("[data-account-name]:visible").allTextContents();
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768;

test("lists every account by ARR, highest first, with a count", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts");
  await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
  await expect(page.getByText("5 of 5")).toBeVisible();
  expect(await accountNames(page)).toEqual([
    "Zambezi Commercial Bank",
    "ZedMobile",
    "Konkola Copper Resources",
    "MegaMart Zambia",
    "SolarZed",
  ]);
  await expectNoHorizontalScroll(page);
});

test("search narrows the list, and no results offers a way back", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts");
  const search = page.getByRole("searchbox", { name: "Search accounts" });

  await search.fill("kitwe");
  await expect(page).toHaveURL(/q=kitwe/);
  await expect.poll(() => accountNames(page)).toEqual(["MegaMart Zambia"]);
  await expect(page.getByText("1 of 5")).toBeVisible();

  await search.fill("no such company");
  await expect(page.getByRole("heading", { name: "No accounts match" })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page).not.toHaveURL(/q=/);
  await expect.poll(async () => (await accountNames(page)).length).toBe(5);
});

test("filters by sector from the Filters panel, shown as a removable chip", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts");
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("checkbox", { name: "Banking" }).click();
  await page.getByRole("checkbox", { name: "Retail" }).click();
  await page.keyboard.press("Escape");

  await expect(page).toHaveURL(/sector=BANKING%2CRETAIL|sector=BANKING,RETAIL/);
  await expect
    .poll(async () => (await accountNames(page)).sort())
    .toEqual(["MegaMart Zambia", "Zambezi Commercial Bank"]);
  await expect(page.getByRole("button", { name: "Remove Sector: Banking" })).toBeVisible();

  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page).not.toHaveURL(/sector=/);
  await expect.poll(async () => (await accountNames(page)).length).toBe(5);
});

test("filters from a shared URL, tier and lifecycle together", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts?tier=TIER2&lifecycle=AT_RISK");
  await expect.poll(() => accountNames(page)).toEqual(["MegaMart Zambia"]);
  await expect(page.getByRole("button", { name: /^Filters/ })).toContainText("2");
});

test("sorts by a column header, both ways", async ({ page }) => {
  test.skip(isPhone(page), "headers are a table feature; phones use the Sort menu");
  await signIn(page);
  await page.goto("/accounts");
  const header = page.getByRole("columnheader", { name: "Account" });

  await header.getByRole("button").click();
  await expect(page).toHaveURL(/sort=name/);
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect
    .poll(() => accountNames(page))
    .toEqual([
      "Konkola Copper Resources",
      "MegaMart Zambia",
      "SolarZed",
      "Zambezi Commercial Bank",
      "ZedMobile",
    ]);

  await header.getByRole("button").click();
  await expect(page).toHaveURL(/sort=-name/);
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect.poll(async () => (await accountNames(page))[0]).toBe("ZedMobile");
});

test("on a phone the Sort menu sorts the cards", async ({ page }) => {
  test.skip(!isPhone(page), "phone layout only");
  await signIn(page);
  await page.goto("/accounts");
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("name");
  await expect(page).toHaveURL(/sort=name/);
  await expect.poll(async () => (await accountNames(page))[0]).toBe("Konkola Copper Resources");
});

test("pages through results", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts?sort=name&pageSize=2");
  const pager = page.getByRole("navigation", { name: "Pagination" });
  await expect(pager.getByText("Page 1 of 3")).toBeVisible();
  await expect(pager.getByRole("button", { name: "Previous page" })).toBeDisabled();

  await pager.getByRole("button", { name: "Next page" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect.poll(() => accountNames(page)).toEqual(["SolarZed", "Zambezi Commercial Bank"]);

  await pager.getByRole("button", { name: "Next page" }).click();
  await expect.poll(() => accountNames(page)).toEqual(["ZedMobile"]);
  await expect(pager.getByRole("button", { name: "Next page" })).toBeDisabled();
});

test("a sales rep sees only their team's accounts (TC-03)", async ({ page }) => {
  await signInAs(page, "mutale@compass.zm");
  await page.goto("/accounts?sort=name");
  await expect(page.getByText("3 of 3")).toBeVisible();
  expect(await accountNames(page)).toEqual([
    "Konkola Copper Resources",
    "SolarZed",
    "Zambezi Commercial Bank",
  ]);
});

// E2-02: Account 360 header + Overview tab, in the docked drawer (?open=<id>).
async function openAccount(page: Page, name: string) {
  // Click once the row is hydrated (a click before that does nothing), then give the drawer
  // time to render. Re-clicking every couple of seconds used to restart the navigation each
  // time, so on a busy server the drawer never opened.
  const row = page.locator("[data-account-name]:visible", { hasText: name });
  await waitForHydration(row);
  await row.click();
  await expect(page).toHaveURL(/open=/, { timeout: 20_000 });
  const drawer = page.getByRole("dialog", { name });
  await expect(drawer.getByRole("heading", { name })).toBeVisible();
  return drawer;
}

test("opening an account shows its header and Overview numbers", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts");
  const drawer = await openAccount(page, "Zambezi Commercial Bank");

  await expect(page).toHaveURL(/open=/);
  await expect(drawer.getByRole("heading", { name: "Zambezi Commercial Bank" })).toBeVisible();
  await expect(drawer.getByText("Banking · Tier 1")).toBeVisible();
  await expect(drawer.getByText("Active", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Mutale Banda")).toBeVisible();

  await expect(drawer.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Seed v0: two active subscriptions, K570,000 a year; no deals yet.
  await expect(drawer.getByTestId("overview-arr")).toHaveText("K570,000");
  await expect(drawer.getByTestId("overview-pipeline")).toHaveText("K0");
  await expect(drawer.getByTestId("overview-weighted")).toHaveText("K0");
  await expect(drawer.getByTestId("overview-engagement")).toHaveText("0 / 100");
  await expect(drawer.getByTestId("overview-health")).toHaveText("1.0");
});

test("the drawer is a deep link and closes with Esc", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts");
  await openAccount(page, "ZedMobile");
  const url = page.url();

  await page.goto(url);
  const drawer = page.getByRole("dialog", { name: "ZedMobile" });
  await expect(drawer.getByTestId("overview-arr")).toHaveText("K510,000");

  // The drawer takes focus once the page is interactive; Esc before that has no listener.
  await expect(drawer).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/open=/);
});

test("the drawer renders without a duplicate React key", async ({ page }) => {
  // The eSPF sync and the consent toggle both reset per account; they once shared one key.
  // React reports it as a console error in development builds (the local e2e server).
  const keyErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && m.text().includes("same key")) keyErrors.push(m.text());
  });
  await signIn(page);
  await page.goto("/accounts");
  // Opened from the list, so the drawer mounts in the browser, where React reports keys.
  await expect(async () => {
    await page.locator("[data-account-name]:visible", { hasText: "ZedMobile" }).click();
    await expect(page).toHaveURL(/open=/, { timeout: 10_000 });
  }).toPass({ timeout: 60_000 });
  const drawer = page.getByRole("dialog", { name: "ZedMobile" });
  await expect(drawer.getByRole("button", { name: "Sync to eSPF" })).toBeVisible();
  await expect(drawer.getByText("Marketing consent")).toBeVisible();
  expect(keyErrors).toEqual([]);
});

test("an unknown account shows 'not available' instead of breaking the list", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts?open=does-not-exist");
  await expect(page.getByRole("heading", { name: "Account not available" })).toBeVisible();
  await expect(page.getByText("5 of 5")).toBeVisible();
});

test("a rep cannot open another team's account by URL (TC-03)", async ({ page }) => {
  await signIn(page);
  await page.goto("/accounts");
  await openAccount(page, "ZedMobile");
  const zedMobileUrl = new URL(page.url());

  await page.context().clearCookies();
  await signInAs(page, "mutale@compass.zm");
  await page.goto(`/accounts${zedMobileUrl.search}`);
  await expect(page.getByRole("heading", { name: "Account not available" })).toBeVisible();
  await expect(page.getByText("K510,000")).toHaveCount(0);
});

// E2-03: Contacts tab - add, edit, delete; inline errors; stance badge; owner-only edits.
test("adds, edits and deletes a contact from the Contacts tab", async ({ page }, info) => {
  test.slow(); // a full add / validate / edit / delete round trip
  // Runs share the database (and a failed run leaves its contact): each uses its own name.
  const last = `Tembo ${info.project.name.replace(/\W/g, "")}${info.repeatEachIndex}${Date.now().toString(36)}`;
  const full = `Lombe ${last}`;
  await signIn(page);
  await page.goto("/accounts");
  const drawer = await openAccount(page, "SolarZed");
  await drawer.getByRole("tab", { name: "Contacts" }).click();
  await expect(page).toHaveURL(/section=contacts/);

  await drawer.getByRole("button", { name: "Add contact" }).click();
  await drawer.getByRole("button", { name: "Save contact" }).click();
  await expect(drawer.getByText("Enter a first name.")).toBeVisible();
  await expect(drawer.getByText("Enter a last name.")).toBeVisible();

  await drawer.getByLabel("First name").fill("Lombe");
  await drawer.getByLabel("Last name").fill(last);
  await drawer.getByLabel("Job title (optional)").fill("Head of IT");
  await drawer.getByLabel("Phone (optional)").fill("97 123 4567");
  await drawer.getByRole("radio", { name: "Influence 4" }).click();
  await drawer.getByRole("radio", { name: "Supporter" }).click();
  await drawer.getByRole("button", { name: "Save contact" }).click();

  const row = drawer.getByRole("listitem").filter({ hasText: full });
  await expect(row).toBeVisible();
  await expect(row.getByText("Head of IT")).toBeVisible();
  await expect(row.getByText("Supporter")).toBeVisible();
  await expect(row.getByText("+260 97 123 4567")).toBeVisible();

  await row.getByRole("button", { name: `Edit ${full}` }).click();
  await drawer.getByRole("radio", { name: "Skeptic" }).click();
  await drawer.getByRole("button", { name: "Save contact" }).click();
  await expect(row.getByText("Skeptic")).toBeVisible();

  await row.getByRole("button", { name: `Delete ${full}` }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: `Delete ${full}?` })).toBeVisible();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
});

test("a teammate sees contacts but only the owner can change them", async ({ page }) => {
  // Two sign-ins and two drawers: more than the default 30 s on a busy shared host.
  test.slow();
  // Zambezi Commercial Bank belongs to Mutale (Lusaka); Bwalya is on the same team.
  await signInAs(page, "bwalya@compass.zm");
  await page.goto("/accounts");
  const drawer = await openAccount(page, "Zambezi Commercial Bank");
  await drawer.getByRole("tab", { name: "Contacts" }).click();
  await expect(drawer.getByRole("heading", { name: "No contacts yet" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Add contact" })).toHaveCount(0);

  await page.context().clearCookies();
  await signInAs(page, "mutale@compass.zm");
  await page.goto("/accounts");
  const own = await openAccount(page, "Zambezi Commercial Bank");
  await own.getByRole("tab", { name: "Contacts" }).click();
  await expect(own.getByRole("button", { name: "Add contact" })).toBeVisible();
});

// E2-04: Services tab - what the account buys, with usage, and the whitespace left.
test("the Services tab shows what the account buys and what it could buy next", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/accounts");
  const drawer = await openAccount(page, "Zambezi Commercial Bank");
  await drawer.getByRole("tab", { name: "Services" }).click();
  await expect(page).toHaveURL(/section=services/);

  // Seed v0: colocation, fibre and MPLS, K570,000 a year; no usage figures yet.
  const owned = drawer.getByRole("list", { name: "Services bought" });
  await expect(owned.getByRole("listitem")).toHaveCount(3);
  await expect(owned.getByRole("listitem").first()).toContainText("MPLS / SD-WAN");
  await expect(owned.getByText("No usage data").first()).toBeVisible();
  await expect(drawer.getByTestId("services-arr")).toHaveText("K570,000");

  // Whitespace: the five catalogue products it does not buy, at list price.
  const whitespace = drawer.getByRole("list", { name: "Not bought yet" });
  await expect(whitespace.getByRole("listitem")).toHaveCount(5);
  await expect(whitespace.getByRole("listitem").first()).toContainText(
    "Disaster Recovery as a Service",
  );
  await expect(drawer.getByTestId("services-whitespace")).toHaveText("K588,000");
});
