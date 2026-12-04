import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signInWait } from "./helpers";

// E13-45: the lead profile. The onboarding step where it is drafted and confirmed, and the
// Settings tab where it is edited, held to its rules next to each field. Each test makes its
// own organisation and leaves the demo one alone.
const RUN = `e2elp${Date.now().toString(36)}`;
const PASSWORD = "long-enough-1";

test.afterAll(async () => {
  const orgs = await db.organisation.findMany({
    where: { name: { startsWith: RUN } },
    select: { id: true },
  });
  const ids = orgs.map((o) => o.id);
  const inOrgs = { where: { organisationId: { in: ids } } };
  await db.auditLog.deleteMany(inOrgs);
  await db.aiArtifact.deleteMany(inOrgs);
  await db.leadProfile.deleteMany(inOrgs);
  await db.pipelineStage.deleteMany(inOrgs);
  await db.product.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

const unique = (info: { project: { name: string }; retry: number }) =>
  `${RUN}${info.project.name.replace(/[^a-z0-9]/g, "")}${info.retry}`;

test("onboarding drafts the lead profile and saves it only when the admin finishes", async ({
  page,
}, info) => {
  test.slow();
  const id = unique(info);
  const company = `${id} Kafue Towers`;
  await page.goto("/signup?plan=growth");
  await page.getByLabel("Your name").fill("Natasha Mwanza");
  await page.getByLabel("Company").fill(company);
  await page.getByLabel("Work email").fill(`${id}@test.local`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Start free trial" }).click();
  await page.waitForURL(/\/onboarding$/, { timeout: signInWait() });

  await page
    .getByLabel(/sell, and to whom/)
    .fill("We lease tower space and sell fibre to banks and mines in Lusaka and Kitwe.");
  await page.getByRole("button", { name: "Draft my setup" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your pipeline stages" })).toBeVisible({
    timeout: 40_000,
  });
  await page.getByRole("button", { name: "Next: sectors" }).click();
  await expect(page.getByTestId("sector-row").first()).toBeVisible();
  await page.getByRole("button", { name: "Next: products" }).click();
  await page.getByRole("button", { name: "Add a product" }).click();
  const row = page.getByTestId("product-row").last();
  await row.getByLabel("Product code").fill("TOWER");
  await row.getByLabel("Product name").fill("Tower space");
  await row.getByLabel("Category").fill("Towers");
  await row.getByLabel("Annual price in Zambian Kwacha").fill("50000");
  await page.getByRole("button", { name: "Next: who you sell to" }).click();

  // Step 4: the profile, with where it came from. Nothing is saved yet.
  await expect(page.getByRole("heading", { level: 1, name: "Who you sell to" })).toBeVisible();
  await expect(page.getByTestId("profile-source")).toBeVisible();
  await expect(
    page.getByTestId("lp-products").getByRole("button", { name: "Tower space" }),
  ).toHaveAttribute("aria-pressed", "true");
  const org = await db.organisation.findFirstOrThrow({ where: { name: company } });
  expect(await db.leadProfile.count({ where: { organisationId: org.id } })).toBe(0);
  await expectNoHorizontalScroll(page);

  // A wrong value is refused next to its field, back on this step.
  await page.getByTestId("lp-sectors").getByRole("button", { name: "Banking" }).click();
  await page.getByTestId("lp-excludedSectors").getByRole("button", { name: "Banking" }).click();
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.locator('[data-field-error="excludedSectors"]')).toContainText(
    "cannot be both",
  );
  await page.getByTestId("lp-excludedSectors").getByRole("button", { name: "Banking" }).click();
  await page.getByLabel("Towns").fill("Lusaka\nKitwe");
  await page.getByRole("button", { name: "Finish setup" }).click();

  await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
  const saved = await db.leadProfile.findFirstOrThrow({ where: { organisationId: org.id } });
  expect(saved).toMatchObject({
    products: ["TOWER"],
    sectors: ["BANKING"],
    towns: ["Lusaka", "Kitwe"],
    origin: "MANUAL",
  });
});

async function organisationWithAdmin(info: { project: { name: string }; retry: number }) {
  const id = `${unique(info)}s`;
  const seeded = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const org = await db.organisation.create({
    data: {
      name: `${id} Chipata Fibre`,
      slug: id,
      status: "ACTIVE",
      plan: "ENTERPRISE",
      onboardedAt: new Date(),
    },
  });
  await db.product.create({
    data: {
      organisationId: org.id,
      code: "FIB",
      name: "Fibre",
      category: "Connectivity",
      listPrice: 1,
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
  return { org, admin };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test("an admin who skipped the profile gets the template and a prompt, and is held to each rule when editing it", async ({
  page,
}, info) => {
  test.slow();
  const { org, admin } = await organisationWithAdmin(info);
  await signInAs(page, admin.email);

  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Lead profile" }).click();
  await expect(page).toHaveURL(/tab=lead-profile/);
  await expect(page.getByRole("heading", { level: 2, name: "Lead profile" })).toBeVisible();
  await expect(page.getByTestId("lead-profile-template")).toBeVisible();
  await expect(page.getByTestId("lead-profile-not-ready")).toBeVisible();
  await expect(page.getByLabel("Countries")).toHaveValue("Zambia");
  await expectNoHorizontalScroll(page);

  // A wrong value: a town far too long. Refused next to the field; nothing saved.
  await page.getByLabel("Towns").fill(`Lusaka\n${"Kabwe".repeat(20)}`);
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByLabel("Towns")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Keep each town under 80 characters.")).toBeVisible();
  expect(await db.leadProfile.count({ where: { organisationId: org.id } })).toBe(0);

  // Fixed, with a sector: saved, ready, and still there after a reload.
  await page.getByLabel("Towns").fill("Lusaka\nChipata");
  await page.getByTestId("lp-sectors").getByRole("button", { name: "Government" }).click();
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Lead profile saved")).toBeVisible();
  await expect(page.getByTestId("lead-profile-not-ready")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Towns")).toHaveValue("Lusaka\nChipata");
  await expect(page.getByTestId("lead-profile-template")).toHaveCount(0);
  const saved = await db.leadProfile.findFirstOrThrow({ where: { organisationId: org.id } });
  expect(saved).toMatchObject({ sectors: ["GOVERNMENT"], towns: ["Lusaka", "Chipata"] });
  expect(
    await db.auditLog.count({ where: { organisationId: org.id, entity: "LeadProfile" } }),
  ).toBe(1);
});
