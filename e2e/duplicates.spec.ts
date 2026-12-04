import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// E18-04: adding a lead that matches one we have warns first; Create anyway still adds it; an
// admin then merges the pair in Settings, Duplicates, and one lead is left.
const TAG = `e2e-dup-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const leads = await db.lead.findMany({
    where: { company: { startsWith: TAG } },
    select: { id: true },
  });
  await db.mergeLog.deleteMany({ where: { keptId: { in: leads.map((l) => l.id) } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

test("warns about a duplicate lead, then merges the pair in Settings", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}`;
  const email = `${prefix.toLowerCase()}@kafuegrain.example`;
  await db.lead.create({
    data: { company: `${prefix} Kafue Grain Ltd`, contactName: "Mwila Banda", email },
  });

  await signIn(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Add lead" }).click();
  const drawer = page.getByRole("dialog", { name: "New lead" });
  await drawer.getByLabel("Company").fill(`${prefix} Kafue Grain`);
  await drawer.getByLabel("Contact name").fill("Mwila B");
  await drawer.getByLabel("Email (optional)").fill(email.toUpperCase());
  await drawer.getByRole("button", { name: "Save lead" }).click();

  const warning = drawer.locator("[data-duplicate-warning]");
  await expect(warning).toBeVisible();
  await expect(warning.locator(`[data-duplicate-match="${prefix} Kafue Grain Ltd"]`)).toBeVisible();
  await expect(warning.getByText("Same email")).toBeVisible();
  await expect.poll(() => db.lead.count({ where: { company: { startsWith: prefix } } })).toBe(1);
  await expectNoHorizontalScroll(page);

  await warning.getByRole("button", { name: "Create anyway" }).click();
  await expect(page.getByText("Lead added")).toBeVisible();
  await expect.poll(() => db.lead.count({ where: { company: { startsWith: prefix } } })).toBe(2);

  await page.goto("/settings?tab=duplicates");
  await expect(page.getByRole("link", { name: "Duplicates" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const pair = page.locator("[data-duplicate-pair]", { hasText: `${prefix} Kafue Grain Ltd` });
  await expect(pair).toHaveCount(1);
  await expect(pair.locator("[data-duplicate-score]")).toHaveText("Score 100");
  await pair.getByRole("button", { name: "Review merge" }).click();
  await expect(pair.locator('[data-merge-field="company"]')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await pair.getByRole("button", { name: `Merge into ${prefix} Kafue Grain Ltd` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Merge" }).click();
  await expect(page.getByText(/^Merged\./)).toBeVisible();
  await expect.poll(() => db.lead.count({ where: { company: { startsWith: prefix } } })).toBe(1);
  await expect(pair).toHaveCount(0);
});
