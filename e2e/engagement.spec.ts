import { expect, test } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// E3-01: log a DC tour from /engagement, see the account engagement score recompute, find the
// event in the log and on the account timeline. Each run adds its own account and removes it.
const TAG = `e2e-eg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("logs a DC tour, recomputes the engagement score and lists the event", async ({
  page,
}, info) => {
  test.slow(); // log, validate, search, drawer round trip
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const name = `${TAG} ${info.project.name} Kansanshi Copper`;
  const account = await db.account.create({
    data: { name, sector: "MINING", ownerId: admin.id },
  });
  await db.contact.create({
    data: { accountId: account.id, firstName: "Chanda", lastName: "Mulenga" },
  });

  await signIn(page);
  await page.goto("/engagement");
  await expect(page.getByRole("heading", { level: 1, name: "Engagement" })).toBeVisible();

  await page.getByRole("button", { name: "Log engagement" }).first().click();
  const drawer = page.getByRole("dialog", { name: "Log engagement" });
  await drawer.getByRole("button", { name: "Save event" }).click();
  await expect(drawer.getByText("Pick the account.")).toBeVisible();

  await drawer.getByRole("radio", { name: "Data-centre tour" }).click();
  await drawer.getByLabel("Account").selectOption({ label: name });
  await drawer.getByLabel("Contact (optional)").selectOption({ label: "Chanda Mulenga" });
  await drawer.getByLabel("Title").fill(`${TAG} Tour of the Lusaka DC`);
  await drawer.getByRole("button", { name: "Save event" }).click();
  await expect(page.getByText("Engagement logged. Account score is now 25.")).toBeVisible();

  const stored = await db.account.findUniqueOrThrow({ where: { id: account.id } });
  expect(stored.engagementScore).toBe(25);

  await page.getByRole("searchbox", { name: "Search engagement" }).fill(TAG);
  await expect(page).toHaveURL(/q=/);
  const row = page.locator("[data-event-title]:visible", { hasText: `${TAG} Tour` });
  await expect(row).toHaveCount(1);
  await row.click();
  const details = page.getByRole("dialog", { name: `${TAG} Tour of the Lusaka DC` });
  await expect(details.getByText("Chanda Mulenga")).toBeVisible();
  await expect(details.getByText("+25")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await details.getByRole("link", { name: "Open the account timeline" }).click();
  await expect(page).toHaveURL(/section=timeline/);
  await expect(page.getByText(`${TAG} Tour of the Lusaka DC`).first()).toBeVisible();
});

test("an empty search shows the no-results state", async ({ page }) => {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  // With no events at all the page shows the empty state instead, so make sure there is one.
  const account = await db.account.create({
    data: { name: `${TAG} Placeholder Ltd`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.engagementEvent.create({
    data: { accountId: account.id, type: "MEETING", title: `${TAG} Intro meeting` },
  });
  await signIn(page);
  await page.goto(`/engagement?q=${TAG}-nothing-matches`);
  await expect(page.getByRole("heading", { name: "No events match" })).toBeVisible();
});

test("works at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto("/engagement");
  await expect(page.getByRole("heading", { level: 1, name: "Engagement" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

// E3-06: events per month split by type for the last 12 months, totals that match the log, a
// title, unit and "what this means" note, and an empty state when no event matches.
test("the engagement chart counts this month's events like the log", async ({ page }) => {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} Chart Holdings`, sector: "RETAIL", ownerId: admin.id },
  });
  const now = new Date();
  await db.engagementEvent.createMany({
    data: [
      { accountId: account.id, type: "DEMO", title: `${TAG} chart demo`, occurredAt: now },
      { accountId: account.id, type: "CALL", title: `${TAG} chart call`, occurredAt: now },
      // Older than the chart's 12 months: the log lists it, the chart total says why it doesn't.
      {
        accountId: account.id,
        type: "MEETING",
        title: `${TAG} chart old meeting`,
        occurredAt: new Date(now.getTime() - 400 * 86_400_000),
      },
    ],
  });
  await signIn(page);
  await page.goto(`/engagement?q=${encodeURIComponent(`${TAG} chart`)}`);

  const chart = page.getByRole("region", { name: "Engagement by month" });
  await expect(
    chart.getByText("Events per month, last 12 months, matching your filters"),
  ).toBeVisible();
  await expect(chart.getByTestId("engagement-chart")).toBeVisible();
  await expect(chart.getByTestId("engagement-chart-total")).toHaveText(
    "2events in the last 12 months",
  );
  await expect(chart.getByRole("list", { name: "Legend" })).toContainText("Tours and demos");

  await chart.getByRole("button", { name: "What this means" }).click();
  await expect(page.getByText(/Tours and demos move the engagement score most/)).toBeVisible();
  await page.keyboard.press("Escape");

  await chart.getByRole("button", { name: "View as table" }).click();
  const table = chart.getByRole("table", { name: "Engagement events by month" });
  await expect(table.locator("tbody tr")).toHaveCount(12);
  await expect(table.locator("tbody tr").last().locator("[data-total]")).toHaveText("2");
  // The log has no date window, so it also lists the older event.
  await expect(page.locator("[data-event-title]:visible")).toHaveCount(3);
  await expectNoHorizontalScroll(page);

  await page.goto(`/engagement?q=${encodeURIComponent(`${TAG}-nothing-matches`)}`);
  await expect(
    page.getByText("No events in the last 12 months match these filters."),
  ).toBeVisible();
});

// Phones: the whole card of a list row opens it, not only its title, from touch and keyboard.
test("on a phone, tapping anywhere on a row card opens it", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1440) >= 768, "phone cards only");
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} Card Holdings`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.engagementEvent.create({
    data: {
      accountId: account.id,
      type: "DEMO",
      title: `${TAG} card demo`,
      occurredAt: new Date(),
    },
  });
  await signIn(page);
  await page.goto(`/engagement?q=${encodeURIComponent(`${TAG} card`)}`);
  const card = page.locator("li:visible", { hasText: `${TAG} card demo` });
  await expect(card).toHaveCount(1);
  // Tap the card's lower right corner, well away from the title text.
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width - 12, box.y + box.height - 8);
  await expect(page).toHaveURL(/open=/);
  await expect(page.getByRole("dialog", { name: `${TAG} card demo` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/open=/);

  // One control per card, reachable from the keyboard.
  const open = card.getByRole("button", { name: `${TAG} card demo` });
  await open.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: `${TAG} card demo` })).toBeVisible();
});

// The chart counts the last 12 months; the log counter says it counts every event, all time,
// so "600 of 600" is not read against the chart's smaller number. A filter narrows the first
// number only.
test("the log counter says it counts every event, all time", async ({ page }) => {
  await signIn(page);
  await page.goto("/engagement");
  const counter = page.getByText(/^\d+ of \d+ events, all time$/);
  await expect(counter).toBeVisible();
  const [, all] = (await counter.textContent())!.match(/of (\d+)/)!;
  await expect(page.getByText(/events? in the last 12 months/)).toBeVisible();

  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Data-centre tour", { exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/types=/);
  await expect(counter).toHaveText(new RegExp(`^\\d+ of ${all} events, all time$`));
  await expectNoHorizontalScroll(page);
});
