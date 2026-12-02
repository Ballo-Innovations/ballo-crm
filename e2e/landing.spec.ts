import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll } from "./helpers";

// Landing page, option A "Product stage" with the nebula hero
// (docs/03-design/01-design-system.md "Landing page"). Public, every section reachable,
// the product preview switches screens, no sideways scroll on phones.

test("a signed-out visitor sees the landing page, not the login page", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "The commercial picture, in one place.",
  );
});

test("the header links jump to each section", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Sections" }).first();
  for (const [name, id] of [
    ["Product", "product"],
    ["Features", "features"],
    ["Who it's for", "roles"],
  ] as const) {
    await nav.getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(page.locator(`#${id}`)).toBeInViewport();
  }
});

test("the product preview switches between Dashboard, Pipeline and Accounts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#product");
  const preview = page.locator("#product");
  const tabs = preview.getByRole("tablist", { name: "Product preview" });

  await expect(tabs.getByRole("tab", { name: "Dashboard" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(preview.getByRole("tabpanel")).toContainText("Weighted pipeline");

  await tabs.getByRole("tab", { name: "Pipeline" }).click();
  await expect(tabs.getByRole("tab", { name: "Pipeline" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(preview.getByRole("tabpanel")).toContainText("Negotiate");

  await tabs.getByRole("tab", { name: "Accounts" }).click();
  await expect(preview.getByRole("tabpanel")).toContainText("Buying committee");
});

test("the hero sits on the nebula, and the backgrounds are hidden from screen readers", async ({
  page,
}) => {
  await page.goto("/");
  const nebula = page.locator("section:has(h1) [data-nebula]");
  await expect(nebula).toHaveCount(1);
  await expect(nebula).toHaveAttribute("aria-hidden", "true");
  await expect(nebula.locator("canvas")).toBeVisible();
  // the closing island keeps its waves
  const waves = page.locator("#sign-in [data-wave]");
  await expect(waves).toHaveCount(1);
  await expect(waves).toHaveAttribute("aria-hidden", "true");
});

test("Pricing in the header opens the pricing page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Sections" }).first();
  await expect(nav.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
});

test("the main buttons start a free trial: header, hero and closing panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  for (const area of [
    page.getByRole("banner"),
    page.locator("section:has(h1)"),
    page.locator("#sign-in"),
  ]) {
    await expect(area.getByRole("link", { name: "Start free trial" }).first()).toHaveAttribute(
      "href",
      "/signup",
    );
  }
});

test("the page is for any B2B team: it names no single customer", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("body")).not.toContainText("Infratel");
});

test("Sign in in the header goes to the login page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("the closing panel's Sign in goes to the login page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.locator("#sign-in").getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/login/);
});

test("at 390px the page never scrolls sideways and the menu opens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expectNoHorizontalScroll(page);

  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("banner").getByRole("navigation", { name: "Sections" }).last();
  await expect(menu.getByRole("link", { name: "Features" })).toBeVisible();
  await menu.getByRole("link", { name: "Features" }).click();
  await expect(page.locator("#features")).toBeInViewport();
});

test("the header is see-through over the hero and floats as a pill once scrolled", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const header = page.getByRole("banner");
  const bar = header.locator("[data-header-bar]");
  await expect(header).toHaveAttribute("data-scrolled", "false");
  await expect(bar).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  // the nebula reaches the top of the page, behind the header
  const nebulaTop = await page
    .locator("[data-nebula]")
    .first()
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(nebulaTop).toBeLessThanOrEqual(0);

  await page.mouse.wheel(0, 600);
  await expect(header).toHaveAttribute("data-scrolled", "true");
  await expect(bar).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  // the pill animates into place over 300ms, so wait for it to settle
  await expect.poll(async () => (await bar.boundingBox())?.y ?? 0).toBeGreaterThan(0); // below the top edge
  await expect.poll(async () => (await bar.boundingBox())?.width ?? 1440).toBeLessThan(1440 - 32); // inset from the sides

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(header).toHaveAttribute("data-scrolled", "false");
});

test("lime is the one signal colour: the New tag and the highlighted figure", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const lime = "rgb(198, 242, 90)";
  await expect(page.getByText("New", { exact: true }).first()).toHaveCSS("background-color", lime);
  // the highlighted KPI in the product preview
  const preview = page.locator("#product").getByRole("tabpanel");
  await expect(preview.locator("[data-kpi-highlight]").first()).toHaveCSS("background-color", lime);
  // text on lime is always black
  await expect(page.getByText("New", { exact: true }).first()).toHaveCSS(
    "color",
    "rgb(13, 13, 13)",
  );
  // the main buttons, the active preview tab and the highlighted bar are lime too
  await expect(
    page.locator("section:has(h1)").getByRole("link", { name: "Start free trial" }),
  ).toHaveCSS("background-color", lime);
  await expect(page.getByRole("tab", { name: "Dashboard" })).toHaveCSS("background-color", lime);
  await expect(preview.locator("[data-bar-highlight]")).toHaveCSS("background-color", lime);
});

test("in dark mode the hero's main button turns lime", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.evaluate(() => {
    document.documentElement.classList.remove("light");
    document.documentElement.classList.add("dark");
  });
  const cta = page.locator("section:has(h1)").getByRole("link", { name: "Start free trial" });
  await expect(cta).toHaveCSS("background-color", "rgb(198, 242, 90)");
  await expect(cta).toHaveCSS("color", "rgb(13, 13, 13)");
});

test("headings use the striped line shadow, and screen readers hear each word once", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "The commercial picture, in one place.",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Your pipeline is waiting.", exact: true }),
  ).toBeVisible();
  const shadowed = page.locator("h1 [data-text], h2 [data-text]");
  expect(await shadowed.count()).toBeGreaterThanOrEqual(4);
  const anim = await shadowed
    .first()
    .evaluate((el) => getComputedStyle(el, "::after").animationName);
  expect(anim).toBe("line-shadow");
  // the stripes are the lime signal
  const stripe = await shadowed
    .first()
    .evaluate((el) => getComputedStyle(el, "::after").backgroundImage);
  expect(stripe).toContain("rgb(198, 242, 90)");
});

test("the warm stone neutrals are in use", async ({ page }) => {
  await page.goto("/");
  const main = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--main").trim(),
  );
  expect(main).toBe("#f5f4f0");
});

test("the logo's needle points north in lime", async ({ page }) => {
  await page.goto("/");
  const north = page.getByRole("banner").locator("[data-needle-north]").first();
  await expect(north).toHaveCSS("fill", "rgb(198, 242, 90)");
});

test("the logo's needle settles on load and turns as the page scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const banner = page.getByRole("banner");
  const needle = banner.locator("[data-needle]").first();
  expect(await needle.evaluate((el) => getComputedStyle(el).animationName)).toBe("needle-settle");
  const logo = banner.getByRole("link").first();
  await page.mouse.wheel(0, 2000);
  await expect
    .poll(() => logo.evaluate((el) => el.style.getPropertyValue("--needle-turn")))
    .not.toBe("0deg");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect
    .poll(() => logo.evaluate((el) => el.style.getPropertyValue("--needle-turn")))
    .toBe("0deg");
});
