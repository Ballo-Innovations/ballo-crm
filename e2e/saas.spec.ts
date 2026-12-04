import { expect, test, type Page } from "@playwright/test";

import { db, DEMO_ORG_ID } from "./db";
import { e2eUser, expectNoHorizontalScroll } from "./helpers";

// ADR-005: sign-up with a trial, the onboarding wizard, the organisation switcher, and one
// organisation not seeing another's records. Each test makes its own people and companies.
const RUN = `e2e${Date.now().toString(36)}`;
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
  const users = { where: { email: { startsWith: RUN } } };
  await db.membership.deleteMany({ where: { user: users.where } });
  await db.user.deleteMany(users);
  await db.$disconnect();
});

const unique = (testInfo: { project: { name: string }; retry: number }) =>
  `${RUN}${testInfo.project.name.replace(/[^a-z0-9]/g, "")}${testInfo.retry}`;

async function signUp(page: Page, id: string, company: string) {
  await page.goto("/signup?plan=growth");
  await expect(
    page.getByRole("heading", { level: 1, name: "Start your free trial" }),
  ).toBeVisible();
  await page.getByLabel("Your name").fill("Natasha Mwanza");
  await page.getByLabel("Company").fill(company);
  await page.getByLabel("Work email").fill(`${id}@test.local`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Start free trial" }).click();
}

test("a new company signs up, sets up its pipeline and products, and lands in its own empty workspace", async ({
  page,
}, testInfo) => {
  const id = unique(testInfo);
  const company = `${id} Kafue Foods`;
  await signUp(page, id, company);

  // Onboarding, step 1: the business.
  await page.waitForURL(/\/onboarding$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Let's set up ${company}`);
  await expectNoHorizontalScroll(page);

  // A description too short to work from is refused, next to the field.
  await page.getByLabel(/sell, and to whom/).fill("Food");
  await page.getByRole("button", { name: "Draft my setup" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Add a little more" })).toBeVisible();

  await page
    .getByLabel(/sell, and to whom/)
    .fill("We supply packaged foods to supermarkets and hotels across Zambia.");
  await page.getByRole("button", { name: "Draft my setup" }).click();

  // Step 2: stages. The draft says where it came from (Brutus, or the standard setup).
  await expect(page.getByRole("heading", { level: 1, name: "Your pipeline stages" })).toBeVisible({
    timeout: 40_000,
  });
  await expect(page.getByTestId("setup-source")).toBeVisible();
  const qualify = page.getByTestId("stage-QUALIFY");
  await qualify.getByRole("textbox").fill("New enquiry");
  await qualify.getByRole("spinbutton").fill("5");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Next: sectors" }).click();

  // Step 3: sectors (E12-15). The proposal is a list to change: rename one, add one.
  await expect(
    page.getByRole("heading", { level: 1, name: "The sectors you sell into" }),
  ).toBeVisible();
  const sectorRows = page.getByTestId("sector-row");
  await expect(sectorRows.first()).toBeVisible();
  await sectorRows.first().getByRole("textbox").fill("Supermarkets");
  await page.getByRole("button", { name: "Add a sector" }).click();
  await sectorRows.last().getByRole("textbox").fill("Hotels and lodges");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Next: products" }).click();

  // Step 4: products.
  await expect(page.getByRole("heading", { level: 1, name: "What you sell" })).toBeVisible();
  const rows = page.getByTestId("product-row");
  const before = await rows.count();
  await page.getByRole("button", { name: "Add a product" }).click();
  const row = rows.nth(before);
  await row.getByLabel("Product code").fill("maize");
  await row.getByLabel("Product name").fill("Maize meal supply");
  await row.getByLabel("Category").fill("Staples");
  await row.getByLabel("Annual price in Zambian Kwacha").fill("2500");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Next: recommendations" }).click();

  // Step 5: recommendation rules (E12-20): Brutus's drafted ones to keep, or an honest empty
  // state when it was not available. Either way the telecom rules never appear.
  await expect(
    page.getByRole("heading", { level: 1, name: "Cross-sell recommendations" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("draft-rule").or(page.getByTestId("rules-empty")).first(),
  ).toBeVisible();
  await expect(page.getByText("Colocation customers without disaster recovery")).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Step 6 (E13-45): the lead profile, kept as drafted.
  await page.getByRole("button", { name: "Next: who you sell to" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Who you sell to" })).toBeVisible();
  await page.getByRole("button", { name: "Finish setup" }).click();

  // The app, in the new organisation: its name and trial in the sidebar, nobody else's data.
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
  const org = await db.organisation.findFirstOrThrow({ where: { name: company } });
  expect(org).toMatchObject({ plan: "GROWTH", status: "TRIALING" });
  expect(org.onboardedAt).not.toBeNull();
  expect(
    await db.product.findFirst({ where: { organisationId: org.id, code: "MAIZE" } }),
  ).toMatchObject({ name: "Maize meal supply", listPrice: 250_000 });

  expect(
    await db.pipelineStage.findFirst({ where: { organisationId: org.id, stage: "QUALIFY" } }),
  ).toMatchObject({ name: "New enquiry", probability: 0.05, enabled: true });

  // The organisation's own sectors, in the order confirmed, the first renamed, one added.
  const sectors = await db.sectorOption.findMany({
    where: { organisationId: org.id },
    orderBy: { order: "asc" },
    select: { name: true },
  });
  expect(sectors[0]?.name).toBe("Supermarkets");
  expect(sectors.at(-1)?.name).toBe("Hotels and lodges");

  // The sidebar names the organisation and its trial (the sidebar is a drawer on a phone).
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByTestId("organisation")).toContainText(company);
  await expect(page.getByTestId("organisation")).toContainText("Trial: 14 days left");

  await page.goto("/pipeline");
  await expect(page.getByText("No deals yet")).toBeVisible();
  await page.goto("/accounts");
  await expect(page.getByText("Zambezi Commercial Bank")).toHaveCount(0);
});

test("sign-up refuses a short password and an email that already has an account", async ({
  page,
}, testInfo) => {
  const id = unique(testInfo);
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Natasha Mwanza");
  await page.getByLabel("Company").fill(`${id} Short Co`);
  await page.getByLabel("Work email").fill(`${id}short@test.local`);
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Start free trial" }).click();
  await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
  await expect(page).toHaveURL(/\/signup/);

  await page.getByLabel("Work email").fill(e2eUser.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Start free trial" }).click();
  await expect(page.getByText("This email already has an account. Sign in instead.")).toBeVisible();
  expect(await db.organisation.count({ where: { name: `${id} Short Co` } })).toBe(0);
});

test("someone in two organisations switches between them and sees each one's records only", async ({
  page,
}, testInfo) => {
  const id = unique(testInfo);
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const second = await db.organisation.create({
    data: {
      name: `${id} Second Co`,
      slug: `${id}-second`,
      status: "ACTIVE",
      plan: "ENTERPRISE",
      onboardedAt: new Date(),
    },
  });
  await db.user.create({
    data: {
      email: `${id}two@test.local`,
      name: `${id} Two Orgs`,
      password: admin.password,
      lastOrganisationId: DEMO_ORG_ID,
      memberships: {
        create: [
          { organisationId: DEMO_ORG_ID, role: "MANAGER" },
          { organisationId: second.id, role: "ADMIN" },
        ],
      },
    },
  });

  await page.goto("/login");
  await page.getByLabel("Work email").fill(`${id}two@test.local`);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 15_000 });

  // In the demo organisation: its accounts are there.
  await page.goto("/accounts");
  await expect(
    page.getByText("Zambezi Commercial Bank").locator("visible=true").first(),
  ).toBeVisible();

  // Switch (the sidebar is a drawer on a phone).
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  const switcher = page.getByTestId("organisation");
  await expect(switcher).toContainText("Luangwa Networks");
  await switcher.click();
  await page.getByRole("menuitem", { name: `${id} Second Co` }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

  // In the second organisation: none of the demo's records, and the admin-only Settings appear.
  await page.goto("/accounts");
  await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
  await expect(page.getByText("Zambezi Commercial Bank")).toHaveCount(0);
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByTestId("organisation")).toContainText(`${id} Second Co`);
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
});

test("an organisation's public form has its name on it, and an unknown one is not found", async ({
  page,
}) => {
  await page.goto("/enquiry?org=luangwa");
  await expect(page.getByText("Luangwa Networks").first()).toBeVisible();
  const missing = await page.goto("/enquiry?org=no-such-company");
  expect(missing?.status()).toBe(404);
});
