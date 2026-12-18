import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signIn, signInWait } from "./helpers";

// E12-14: the platform admin console. The seeded admin is a platform admin (never on prod); a
// company that signs up is what the console acts on, and its own admin is the "everyone else"
// for whom the console does not exist.
const RUN = `e2epc${Date.now().toString(36)}`;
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
  await db.pipelineStage.deleteMany(inOrgs);
  await db.product.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

const unique = (testInfo: { project: { name: string }; retry: number }) =>
  `${RUN}${testInfo.project.name.replace(/[^a-z0-9]/g, "")}${testInfo.retry}`;

/** A company signed up through the form (Starter, on trial) and already past onboarding. */
async function signUpCompany(page: Page, id: string, company: string) {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Natasha Mwanza");
  await page.getByLabel("Company").fill(company);
  await page.getByLabel("Work email").fill(`${id}@test.local`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Start free trial" }).click();
  await page.waitForURL(/\/onboarding$/, { timeout: signInWait() });
  const org = await db.organisation.findFirstOrThrow({ where: { name: company } });
  await db.organisation.update({ where: { id: org.id }, data: { onboardedAt: new Date() } });
  return org;
}

async function openOrganisation(page: Page, company: string) {
  await page.getByLabel("Search organisations").fill(company);
  await page.locator("[data-org-name]:visible", { hasText: company }).first().click();
  const panel = page.getByRole("dialog", { name: company });
  await expect(panel).toBeVisible();
  return panel;
}

test("a platform admin runs an organisation from the console, and it is audited", async ({
  page,
  browser,
}, testInfo) => {
  test.slow(); // two people, and every console command in turn
  const id = unique(testInfo);
  const company = `${id} Kafue Foods`;

  // The customer: signed in, in their own browser, for the whole test.
  const customerContext = await browser.newContext();
  const customer = await customerContext.newPage();
  const org = await signUpCompany(customer, id, company);
  await customer.goto("/dashboard");
  await expect(customer.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // The platform admin gets to the console from the app's sidebar (a drawer on a phone).
  await signIn(page);
  await page.goto("/dashboard");
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByTestId("platform-link").click();
  await page.waitForURL(/\/platform$/);
  await expect(page.getByRole("heading", { level: 1, name: "Organisations" })).toBeVisible();
  await expect(page.getByTestId("platform-summary")).toContainText("on the platform");
  await expect(
    page.locator("[data-org-name]:visible", { hasText: "Luangwa Networks" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Search: nothing found, then cleared.
  await page.getByLabel("Search organisations").fill("zzz-no-such-company");
  await expect(page.getByText("No organisation matches")).toBeVisible();
  await page.getByRole("button", { name: /clear/i }).click();
  await expect(page.locator("[data-org-name]:visible").first()).toBeVisible();

  // The new company: Starter, trialing, one active member.
  const panel = await openOrganisation(page, company);
  await expect(panel.getByTestId("org-status")).toHaveText("Trialling");
  await expect(panel.getByTestId("org-plan")).toHaveText("Starter");
  await expect(panel).toContainText("1 of 5");
  await expectNoHorizontalScroll(page);

  // Change its plan.
  await panel.getByRole("radio", { name: "Growth" }).click();
  await expect(page.getByText("Plan changed to Growth", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("org-plan")).toHaveText("Growth");

  // Extend, then end, its trial: the customer becomes read-only at once.
  const trialBefore = await panel.getByTestId("org-trial").innerText();
  await panel.getByRole("button", { name: "Extend 7 days" }).click();
  await expect(page.getByText("Trial extended by 7 days", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("org-trial")).not.toHaveText(trialBefore);
  await panel.getByRole("button", { name: "End trial now" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "End trial" }).click();
  await expect(page.getByText("Trial ended", { exact: true }).first()).toBeVisible();
  await expect(panel.getByTestId("org-status")).toHaveText("Trial ended");
  await customer.goto("/dashboard");
  await expect(customer.getByTestId("read-only-banner")).toBeVisible();

  // Set it active: full use again, at once.
  await panel.getByRole("button", { name: "Set active" }).click();
  await expect(page.getByText("Set to active", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("org-status")).toHaveText("Active");
  await customer.goto("/dashboard");
  await expect(customer.getByTestId("read-only-banner")).toHaveCount(0);

  // Suspend it: the confirm can be cancelled; confirmed, the customer's live session is closed.
  await panel.getByRole("button", { name: "Suspend" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByTestId("org-status")).toHaveText("Active");
  await panel.getByRole("button", { name: "Suspend" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("Organisation suspended", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("org-status")).toHaveText("Suspended");

  await customer.goto("/dashboard");
  await expect(customer.getByRole("heading", { name: `${company} is suspended` })).toBeVisible();
  await expectNoHorizontalScroll(customer);
  expect((await customer.request.get("/api/v1/leads")).status()).toBe(401);
  const form = await customer.goto(`/enquiry?org=${org.slug}`);
  expect(form?.status()).toBe(404);

  // Reactivate: it comes back as it was (active).
  await panel.getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByText("Organisation reactivated", { exact: true })).toBeVisible();
  await expect(panel.getByTestId("org-status")).toHaveText("Active");
  await customer.goto("/dashboard");
  await expect(customer.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  expect((await customer.request.get("/api/v1/leads")).status()).toBe(200);

  // Every command is in the customer's audit log, with the platform admin as the actor.
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const rows = await db.auditLog.findMany({
    where: { organisationId: org.id, entity: "Organisation", action: "UPDATE", actorId: admin.id },
  });
  expect(rows).toHaveLength(6);

  // The modal closes and the URL forgets it.
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await customerContext.close();
});

test("for anyone who is not a platform admin the console does not exist", async ({
  page,
}, testInfo) => {
  const id = `${unique(testInfo)}x`;
  const org = await signUpCompany(page, id, `${id} Mwanza Hardware`);

  // By URL: a 404, though they are an admin of their own organisation.
  const response = await page.goto("/platform");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Organisations" })).toHaveCount(0);

  // By API: 404 for the list and for a command, and nothing changes.
  const list = await page.request.get("/api/v1/platform/organisations");
  expect(list.status()).toBe(404);
  const command = await page.request.patch(`/api/v1/platform/organisations/${org.id}`, {
    data: { action: "changePlan", plan: "ENTERPRISE" },
  });
  expect(command.status()).toBe(404);
  expect((await db.organisation.findUniqueOrThrow({ where: { id: org.id } })).plan).toBe("STARTER");

  // And no link to it in the app.
  await page.goto("/dashboard");
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByTestId("organisation")).toBeVisible();
  await expect(page.getByTestId("platform-link")).toHaveCount(0);
});

test("signed out, the console asks for a sign-in and its API answers 401", async ({ page }) => {
  await page.goto("/platform");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fplatform/);
  expect((await page.request.get("/api/v1/platform/organisations")).status()).toBe(401);
});
