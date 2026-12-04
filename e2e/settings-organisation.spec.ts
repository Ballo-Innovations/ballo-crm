import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signInWait } from "./helpers";

// E12-16: Settings, Organisation. Money shows in every screen, so each test works in an
// organisation of its own and leaves the demo organisation alone.
const RUN = `e2eloc${Date.now().toString(36)}`;

test.afterAll(async () => {
  const orgs = await db.organisation.findMany({
    where: { name: { startsWith: RUN } },
    select: { id: true },
  });
  const inOrgs = { where: { organisationId: { in: orgs.map((o) => o.id) } } };
  await db.product.deleteMany(inOrgs);
  await db.auditLog.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

/** A kwacha organisation in Lusaka time, an admin, and one product at K48,000 a year. */
async function newOrganisation(testInfo: { project: { name: string }; retry: number }) {
  const id = `${RUN}${testInfo.project.name.replace(/[^a-z0-9]/g, "")}${testInfo.retry}`;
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
  await db.product.create({
    data: {
      organisationId: org.id,
      code: "BOX",
      name: `${id} Gift box`,
      category: "Goods",
      listPrice: 4_800_000,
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

test("an admin sets the currency and time zone; amounts are shown in it, not converted", async ({
  page,
}, testInfo) => {
  test.slow();
  const { org, admin } = await newOrganisation(testInfo);
  await signInAs(page, admin.email);

  // Through the normal navigation (the sidebar is a drawer on a phone).
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Organisation" }).click();
  await expect(page).toHaveURL(/tab=organisation/);
  await expect(page.getByRole("heading", { name: "Currency and time zone" })).toBeVisible();

  // The defaults: kwacha and Lusaka, nothing to save yet.
  await expect(page.getByLabel("Currency")).toHaveValue("ZMW");
  await expect(page.getByLabel("Time zone")).toHaveValue("Africa/Lusaka");
  await expect(page.getByTestId("locale-preview")).toContainText("K250,000");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expectNoHorizontalScroll(page);

  // Money is recorded, so dollars need a confirmation that amounts are not converted.
  await page.getByLabel("Currency").selectOption("USD");
  await page.getByLabel("Time zone").selectOption("America/New_York");
  await expect(page.getByTestId("locale-preview")).toContainText("$250,000");
  await expect(page.getByText("Amounts are not converted.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

  // Yen have no decimals: refused outright while money is recorded.
  await page.getByLabel("Currency").selectOption("JPY");
  await expect(page.getByText(/Pick a currency with 2 decimals/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

  await page.getByLabel("Currency").selectOption("USD");
  await page.getByRole("checkbox", { name: /amounts stay as they are/ }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Currency and time zone saved")).toBeVisible({ timeout: 30_000 });

  const saved = await db.organisation.findUniqueOrThrow({ where: { id: org.id } });
  expect(saved).toMatchObject({ currency: "USD", timeZone: "America/New_York" });
  const product = await db.product.findFirstOrThrow({ where: { organisationId: org.id } });
  expect(product.listPrice).toBe(4_800_000);

  // The catalogue shows the same stored price in dollars.
  await page.getByRole("link", { name: "Products" }).click();
  await expect(page).toHaveURL(/tab=products/);
  await expect(page.getByText("$48,000")).toBeVisible();

  // After a reload the settings are as saved.
  await page.goto("/settings?tab=organisation");
  await expect(page.getByLabel("Currency")).toHaveValue("USD");
  await expect(page.getByLabel("Time zone")).toHaveValue("America/New_York");
});
