import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signInWait } from "./helpers";

// E12-15: Settings, Sectors. Sector names show on every screen, so each test works in an
// organisation of its own and leaves the demo organisation's list alone.
const RUN = `e2esc${Date.now().toString(36)}`;

test.afterAll(async () => {
  const orgs = await db.organisation.findMany({
    where: { name: { startsWith: RUN } },
    select: { id: true },
  });
  const inOrgs = { where: { organisationId: { in: orgs.map((o) => o.id) } } };
  await db.lead.deleteMany(inOrgs);
  await db.account.deleteMany(inOrgs);
  await db.auditLog.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

/** An organisation with the standard sectors, an admin, and one account in Mining. */
// One organisation per test, project and retry: the slug must be unique.
async function newOrganisation(
  testInfo: { project: { name: string }; retry: number },
  test: string,
) {
  const id = `${RUN}${test}${testInfo.project.name.replace(/[^a-z0-9]/g, "")}${testInfo.retry}`;
  const seeded = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const org = await db.organisation.create({
    data: {
      name: `${id} Kafue Foods`,
      slug: id,
      status: "ACTIVE",
      plan: "ENTERPRISE",
      onboardedAt: new Date(),
    },
  });
  const admin = await db.user.create({
    data: {
      email: `${id}admin@test.local`,
      name: `${id} admin`,
      password: seeded.password,
      lastOrganisationId: org.id,
      memberships: { create: { organisationId: org.id, role: "ADMIN" } },
    },
  });
  await db.account.create({
    data: {
      organisationId: org.id,
      name: `${id} Copperbelt Mills`,
      sector: "MINING",
      ownerId: admin.id,
    },
  });
  return { org, admin };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

const row = (page: Page, key: string) =>
  page.locator(`[data-testid="sector-row"][data-key="${key}"]`);

test("an admin renames, adds and archives sectors, cannot delete one in use, and the lists follow", async ({
  page,
}, testInfo) => {
  test.slow();
  const { org, admin } = await newOrganisation(testInfo, "a");
  await signInAs(page, admin.email);

  // Through the normal navigation (the sidebar is a drawer on a phone).
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Sectors" }).click();
  await expect(page).toHaveURL(/tab=sectors/);
  await expect(page.getByRole("heading", { level: 2, name: "Sectors" })).toBeVisible();

  // The standard eight, nothing to save yet.
  await expect(page.getByTestId("sector-row")).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Save sectors" })).toBeDisabled();
  await expectNoHorizontalScroll(page);

  // Mining holds an account: it says so and cannot be deleted. NGO holds nothing.
  await expect(row(page, "MINING").getByTestId("sector-used")).toContainText("Used by 1 account");
  await expect(row(page, "MINING").getByRole("button", { name: /^Delete/ })).toBeDisabled();
  await expect(row(page, "NGO").getByRole("button", { name: /^Delete/ })).toBeEnabled();

  // A duplicate name is refused next to its field, and nothing is saved.
  await page.getByRole("button", { name: "Add a sector" }).click();
  const added = page.getByTestId("sector-row").last();
  await added.getByRole("textbox").fill("banking");
  await page.getByRole("button", { name: "Save sectors" }).click();
  await expect(added.getByTestId("sector-name-error")).toHaveText(
    "Give each sector a different name.",
  );

  // Fix it, rename Mining, archive Retail, delete NGO, move the new one to the top.
  await added.getByRole("textbox").fill("Agriculture");
  await expect(added.getByTestId("sector-name-error")).toHaveCount(0);
  await row(page, "MINING").getByRole("textbox").fill("Mining & quarrying");
  await row(page, "RETAIL").getByRole("switch", { name: "Use Retail" }).click();
  await row(page, "NGO").getByRole("button", { name: "Delete NGO" }).click();
  for (let i = 0; i < 7; i++) {
    await page.getByRole("button", { name: "Move Agriculture up" }).click();
  }
  await page.getByRole("button", { name: "Save sectors" }).click();
  await expect(page.getByText("Sectors saved")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("No unsaved changes.")).toBeVisible();

  const saved = await db.sectorOption.findMany({
    where: { organisationId: org.id },
    orderBy: { order: "asc" },
    select: { key: true, name: true, archived: true },
  });
  expect(saved[0]).toEqual({ key: "AGRICULTURE", name: "Agriculture", archived: false });
  expect(saved.find((s) => s.key === "MINING")?.name).toBe("Mining & quarrying");
  expect(saved.find((s) => s.key === "RETAIL")?.archived).toBe(true);
  expect(saved.some((s) => s.key === "NGO")).toBe(false);

  // After a reload the list is as saved.
  await page.reload();
  await expect(page.getByTestId("sector-row").first().getByRole("textbox")).toHaveValue(
    "Agriculture",
  );

  // The accounts list shows the new name and filters by the organisation's own list.
  await page.goto("/accounts");
  await expect(page.getByText("Mining & quarrying").first()).toBeVisible();
  // The leads form offers the new sector and not the archived one.
  await page.goto("/leads?open=new");
  const picker = page.locator('select[name="sector"]');
  await expect(picker.locator("option", { hasText: "Agriculture" })).toHaveCount(1);
  await expect(picker.locator("option", { hasText: "Retail" })).toHaveCount(0);
});

test("the sector page keeps working after a rename: links use the key", async ({
  page,
}, testInfo) => {
  test.slow();
  const { org, admin } = await newOrganisation(testInfo, "b");
  await db.sectorOption.updateMany({
    where: { organisationId: org.id, key: "EDUCATION_HEALTH" },
    data: { name: "Schools and clinics" },
  });
  await signInAs(page, admin.email);
  await page.goto("/forecast/vsi/education-health");
  await expect(page.getByRole("heading", { level: 1, name: "Schools and clinics" })).toBeVisible({
    timeout: 30_000,
  });
  // A key the organisation does not have (another organisation's, or none) is a 404.
  const missing = await page.goto("/forecast/vsi/agriculture");
  expect(missing?.status()).toBe(404);
});
