import { expect, test } from "@playwright/test";
import { Prisma } from "@prisma/client";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E13-46: Settings, Do not contact. An admin adds an entry (after a wrong value), imports a list
// with a bad line, removes an entry, and sets the retention periods within their limits. Each
// run uses its own values and removes them.
const TAG = `e2e-dnc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

test.afterAll(async () => {
  await db.doNotContact.deleteMany({
    where: { organisationId: DEMO_ORG_ID, value: { contains: TAG } },
  });
  await db.organisation.update({
    where: { id: DEMO_ORG_ID },
    data: { leadRetention: Prisma.DbNull },
  });
  await db.$disconnect();
});

test("an admin adds, imports and removes entries and sets retention", async ({ page }, info) => {
  test.slow();
  const run = `${TAG}-${info.project.name.replace(/\W/g, "")}${info.retry}`;
  await signIn(page);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Do not contact" }).click();
  await expect(page).toHaveURL(/tab=dnc/);
  await expect(page.getByRole("heading", { name: "Do not contact", exact: true })).toBeVisible();

  // Wrong input: a phone that is not a phone number.
  const add = page.getByRole("form", { name: "Add to the do-not-contact list" });
  await add.getByLabel("Kind").selectOption("PHONE");
  await add.getByLabel("Email, phone, domain or id").fill("not a phone");
  await add.getByRole("button", { name: "Add" }).click();
  await expect(add.getByText("This is not a valid value for its kind.")).toBeVisible();

  // Happy path: an email, normalised.
  await add.getByLabel("Kind").selectOption("EMAIL");
  await add.getByLabel("Email, phone, domain or id").fill(`Ruth@${run}.Example`);
  await add.getByLabel("Reason (optional)").fill("Asked by phone");
  await add.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Added to the list")).toBeVisible();
  await expect(page.getByText(`ruth@${run}.example`).first()).toBeVisible();

  // Import with one bad line.
  await page.getByLabel("List", { exact: true }).fill(`${run}.example\nwho knows`);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("1 added")).toBeVisible();
  await expect(page.getByText(/1 line was not imported/)).toBeVisible();
  await expect(page.getByText(`${run}.example`, { exact: true }).first()).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Remove the email entry.
  const row = page
    .locator(":is(tr, li)", { has: page.getByText(`ruth@${run}.example`, { exact: true }) })
    .filter({ visible: true })
    .first();
  await row.getByRole("button", { name: "Row actions" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Removed from the list")).toBeVisible();
  await expect(page.getByText(`ruth@${run}.example`, { exact: true })).toHaveCount(0);
  expect(
    await db.doNotContact.count({
      where: { organisationId: DEMO_ORG_ID, value: `${run}.example` },
    }),
  ).toBe(1);

  // Retention: outside the limits is refused, inside is saved.
  const periods = page.getByRole("form", { name: "Retention periods" });
  await periods.getByLabel("Rejected leads, days").fill("5");
  await periods.getByRole("button", { name: "Save periods" }).click();
  await expect(periods.getByText("Rejected leads: choose 30 to 365 days.")).toBeVisible();
  await periods.getByLabel("Rejected leads, days").fill("60");
  await periods.getByRole("button", { name: "Save periods" }).click();
  await expect(page.getByText("Retention periods saved")).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("form", { name: "Retention periods" }).getByLabel("Rejected leads, days"),
  ).toHaveValue("60");
  await expectNoHorizontalScroll(page);
});
