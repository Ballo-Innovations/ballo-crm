import { expect, test } from "@playwright/test";

import { DEMO_ORG_ID, db } from "./db";
import { expectNoHorizontalScroll, signIn } from "./helpers";

// E13-09: Settings, Lead sources. An admin opens a source, turns it off and on, enters a wrong
// threshold and sees the field error, runs it now and sees the result, and sees a failing source
// with its error in the run history. Desktop and phone use different sources so the two runs do
// not touch the same row; each is put back afterwards.
const SOURCES = {
  desktop: { toggle: "email", toggleLabel: "Email", failing: "api", failingLabel: "API" },
  phone: { toggle: "sms", toggleLabel: "SMS", failing: "web-form", failingLabel: "Website form" },
};
const pick = (project: string) => (project.includes("390") ? SOURCES.phone : SOURCES.desktop);
const ERROR = "The provider refused the key (e2e).";

test.afterAll(async () => {
  for (const s of Object.values(SOURCES)) {
    await db.leadSource.updateMany({
      where: { organisationId: DEMO_ORG_ID, key: { in: [s.toggle, s.failing] } },
      data: { enabled: true, threshold: 70, lastStatus: null },
    });
    await db.leadSourceRun.deleteMany({ where: { organisationId: DEMO_ORG_ID, error: ERROR } });
  }
  await db.$disconnect();
});

test("an admin turns a source off and on, fixes a wrong value and runs it now", async ({
  page,
}, info) => {
  test.slow();
  const s = pick(info.project.name);
  await signIn(page);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Lead sources" }).click();
  await expect(page).toHaveURL(/tab=lead-sources/);
  await expect(page.getByRole("heading", { name: "Lead sources", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Plan use" })).toBeVisible();
  await expect(page.getByRole("link", { name: "do-not-contact list" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page
    .locator(":is(tr, li)", { has: page.getByText(s.toggleLabel, { exact: true }) })
    .filter({ visible: true })
    .first()
    .getByRole("button", { name: new RegExp(s.toggleLabel) })
    .first()
    .click();
  const drawer = page.getByRole("dialog", { name: s.toggleLabel });
  await expect(drawer).toBeVisible();

  // Off, then on again.
  const toggle = drawer.getByRole("switch", { name: `${s.toggleLabel} on` });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(page.getByText(`${s.toggleLabel} is off`)).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(
    (
      await db.leadSource.findFirstOrThrow({
        where: { organisationId: DEMO_ORG_ID, key: s.toggle },
      })
    ).enabled,
  ).toBe(false);
  await toggle.click();
  await expect(page.getByText(`${s.toggleLabel} is on`)).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  // A wrong value, then a right one.
  const form = drawer.getByRole("form", { name: `${s.toggleLabel} settings` });
  await form.getByLabel("Review threshold (0 to 100)").fill("150");
  await form.getByRole("button", { name: "Save settings" }).click();
  await expect(form.getByText("Enter a threshold from 0 to 100.")).toBeVisible();
  await form.getByLabel("Review threshold (0 to 100)").fill("65");
  await form.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved")).toBeVisible();
  expect(
    (
      await db.leadSource.findFirstOrThrow({
        where: { organisationId: DEMO_ORG_ID, key: s.toggle },
      })
    ).threshold,
  ).toBe(65);

  // Run now shows the result: a webhook source has nothing to fetch.
  await drawer.getByRole("button", { name: "Run now" }).click();
  await expect(drawer.locator("[data-run-result]")).toContainText("Not run");
  await expect(drawer.getByRole("list", { name: "Runs" })).toContainText("Not run");
  await expectNoHorizontalScroll(page);
});

test("a failing source shows as failing, with its error in the run history", async ({
  page,
}, info) => {
  test.slow();
  const s = pick(info.project.name);
  const row = await db.leadSource.update({
    where: { organisationId_key: { organisationId: DEMO_ORG_ID, key: s.failing } },
    data: { enabled: true, lastStatus: "FAILED", lastRunAt: new Date() },
  });
  await db.leadSourceRun.create({
    data: {
      sourceId: row.id,
      sourceKey: s.failing,
      status: "FAILED",
      error: ERROR,
      finishedAt: new Date(),
    },
  });
  await signIn(page);
  await page.goto(`/settings?tab=lead-sources&open=${s.failing}`);
  const drawer = page.getByRole("dialog", { name: s.failingLabel });
  await expect(drawer.getByText("Failing").first()).toBeVisible();
  await expect(drawer.getByRole("list", { name: "Runs" })).toContainText(ERROR);
  await expect(drawer.getByText(/secret/i).first()).toBeVisible();
  await expect(drawer.getByText(/whsec_/)).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});

test("other roles cannot open the page", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Work email").fill("chanda@compass.zm");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Compass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 30_000 });
  const res = await page.goto("/settings?tab=lead-sources");
  expect(res?.status()).toBe(403);
});
