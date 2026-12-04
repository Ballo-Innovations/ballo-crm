import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db, withRole } from "./db";

// E10-07 (TC-81): every page works at 390px: no sideways page scroll, the nav collapses behind
// a menu button, tables scroll inside their own box or stack, detail views take the full
// width, and the kanban scrolls column by column. The checks run in both projects; the ones
// that are only true on a phone are skipped on desktop.
const TAG = `e2e-m390-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

const isPhone = (page: { viewportSize: () => { width: number } | null }) =>
  (page.viewportSize()?.width ?? 1280) <= 480;

/** Every screen of the app, including the ones behind tabs and switches. */
const PAGES = [
  "/dashboard",
  "/dashboard/sales",
  "/pipeline",
  "/pipeline?view=list",
  "/pipeline/focus",
  "/accounts",
  "/accounts?tab=abm",
  "/leads",
  "/forecast",
  "/forecast/vsi/banking",
  "/engagement",
  "/contracts",
  "/intelligence",
  "/intelligence?severity=warning",
  "/settings",
  "/settings?tab=audit",
  "/settings?tab=keys",
  "/settings?tab=webhooks",
  "/settings?tab=duplicates",
  "/settings?tab=fields",
  "/settings?tab=privacy",
  "/settings?tab=api",
  "/kit",
];

test("no page scrolls sideways", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  for (const path of PAGES) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1 }).first(), path).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} should not scroll sideways`).toBeLessThanOrEqual(0);
  }
});

test("the nav collapses behind a menu button on a phone", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  const menu = page.getByRole("button", { name: "Open menu" });
  const nav = page.getByRole("complementary", { name: "Main navigation" });
  test.skip(!isPhone(page), "the sidebar is always there on desktop");
  await expect(menu).toBeVisible();
  // Closed, the nav is parked off-screen.
  await expect(nav.getByRole("link", { name: "Pipeline" })).not.toBeInViewport();
  await menu.click();
  await expect(nav.getByRole("link", { name: "Pipeline" })).toBeInViewport();
  await nav.getByRole("link", { name: "Pipeline" }).click();
  await expect(page).toHaveURL(/\/pipeline$/, { timeout: 15_000 });
  await expectNoHorizontalScroll(page);
});

test("wide tables scroll inside their own box, not the page", async ({ page }) => {
  test.skip(!isPhone(page), "the tables fit on desktop");
  await signIn(page);
  for (const [path, label] of [
    ["/forecast", "Vertical Sales Index"],
    ["/dashboard/sales", "Pipeline by stage"],
  ] as const) {
    await page.goto(path);
    const table = page.getByRole("table", { name: label });
    await expect(table).toBeVisible();
    const box = await table.evaluate((el) => {
      const scroller = el.parentElement!;
      return { inner: scroller.scrollWidth, outer: scroller.clientWidth, page: window.innerWidth };
    });
    // The scroller is no wider than the screen; the table inside it may be.
    expect(box.outer, `${path}: the scroller fits the screen`).toBeLessThanOrEqual(box.page);
    expect(box.inner, `${path}: the table keeps its columns`).toBeGreaterThanOrEqual(box.outer);
    await expectNoHorizontalScroll(page);
  }
});

test("a detail view takes the full width of a phone, and the kanban scrolls by column", async ({
  page,
}, info) => {
  test.skip(!isPhone(page), "a phone layout");
  const prefix = `${TAG}-${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  const deal = await db.opportunity.create({
    data: {
      accountId: account.id,
      ownerId: admin.id,
      name: `${prefix} Racks`,
      amount: 500_000_00,
      stage: "QUALIFY",
      closeDate: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  await signIn(page);

  // Kanban: the columns sit side by side in a strip that scrolls and snaps, column by column.
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}`);
  const qualify = page.getByRole("region", { name: "Qualify", exact: true });
  const negotiate = page.getByRole("region", { name: "Negotiate", exact: true });
  await expect(qualify).toBeInViewport();
  await expect(negotiate).not.toBeInViewport();
  const strip = await qualify.evaluate((el) => {
    const scroller = el.parentElement!;
    const style = getComputedStyle(scroller);
    return {
      scrolls: scroller.scrollWidth > scroller.clientWidth,
      snap: style.scrollSnapType,
      column: el.getBoundingClientRect().width / window.innerWidth,
    };
  });
  expect(strip.scrolls).toBe(true);
  expect(strip.snap).toContain("x");
  expect(strip.column).toBeGreaterThan(0.6); // one column fills most of the screen
  await negotiate.scrollIntoViewIfNeeded();
  await expect(negotiate).toBeInViewport();
  await expectNoHorizontalScroll(page);

  // Detail views: the deal and the account each take the width of the phone.
  for (const [path, name] of [
    [`/pipeline?open=${deal.id}`, `${prefix} Racks`],
    [`/accounts?open=${account.id}`, `${prefix} Kafue Foods`],
  ] as const) {
    await page.goto(path);
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog).toBeVisible();
    const width = await dialog.evaluate(
      (el) => el.getBoundingClientRect().width / window.innerWidth,
    );
    expect(width, `${name} fills the phone`).toBeGreaterThan(0.9);
    await expectNoHorizontalScroll(page);
  }
});
