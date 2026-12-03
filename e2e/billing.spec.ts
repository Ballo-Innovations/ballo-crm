import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { expectNoHorizontalScroll, signInWait } from "./helpers";

// E12-10: an ADMIN pays for a plan by mobile money in Settings, Billing. The payer approves on
// their phone (mock-integrations approves after a few seconds; 0977000002 is declined, like
// Lipila's sandbox), the tab updates by itself, a confirmed payment makes the organisation
// ACTIVE with a paid-until date and an invoice, a declined one changes nothing, and paying is
// the way out of read-only after the trial. Needs mock-integrations with the payment endpoints
// at INTEGRATIONS_URL. Each test signs up its own company.
const RUN = `e2ebl${Date.now().toString(36)}`;
const PASSWORD = "long-enough-1";
// The mock approves after a few seconds and the tab checks every 3; a busy machine needs more.
const APPROVAL = 60_000;
const PAYMENT_TEST_TIMEOUT = 300_000;

test.afterAll(async () => {
  test.setTimeout(120_000);
  const orgs = await db.organisation.findMany({
    where: { name: { startsWith: RUN } },
    select: { id: true },
  });
  const ids = orgs.map((o) => o.id);
  const inOrgs = { where: { organisationId: { in: ids } } };
  await db.payment.deleteMany(inOrgs);
  await db.integrationLog.deleteMany(inOrgs);
  await db.auditLog.deleteMany(inOrgs);
  await db.aiArtifact.deleteMany(inOrgs);
  await db.pipelineStage.deleteMany(inOrgs);
  await db.product.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

/** One per test, project and retry: each test signs up its own company and admin. */
const unique = (testInfo: { project: { name: string }; retry: number }, test: string) =>
  `${RUN}${test}${testInfo.project.name.replace(/[^a-z0-9]/g, "")}${testInfo.retry}`;

async function signUpCompany(page: Page, id: string, company: string) {
  await page.goto("/signup?plan=growth");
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

async function openBilling(page: Page) {
  await page.goto("/settings?tab=billing");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Billing" })).toHaveAttribute("aria-current", "page");
}

test("an admin pays for a plan during the trial and gets an invoice", async ({
  page,
}, testInfo) => {
  // Sign-up, then a payment approved a few seconds later on the "phone", each a server round
  // trip: more than the default allowance on a shared, busy machine.
  test.setTimeout(PAYMENT_TEST_TIMEOUT);
  const id = unique(testInfo, "a");
  const company = `${id} Kafue Foods`;
  const org = await signUpCompany(page, id, company);

  await openBilling(page);
  const summary = page.getByTestId("billing-summary");
  await expect(summary).toContainText("Free trial of Growth");
  await expect(page.getByText("No payments yet.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  const form = page.getByRole("form", { name: "Pay for a plan" });
  // Starter, one active member: K450 for a month from the end of the trial.
  await form.getByText("Starter", { exact: true }).click();
  await expect(page.getByTestId("billing-quote")).toContainText("1 user x K450");
  await expect(form.getByRole("link", { name: "Talk to us" })).toHaveAttribute("href", "/enquiry");

  // No number, then a number that is not a Zambian mobile number: told so, nothing sent.
  await form.getByRole("button", { name: "Pay K450" }).click();
  await expect(form.getByText("Enter a Zambian mobile money number")).toBeVisible();
  await form.getByLabel("Mobile money number").fill("12345");
  await form.getByRole("button", { name: "Pay K450" }).click();
  await expect(form.getByText("Enter a Zambian mobile money number")).toBeVisible();
  expect(await db.payment.count({ where: { organisationId: org.id } })).toBe(0);

  await form.getByLabel("Mobile money number").fill("097 123 4567");
  await expect(
    form.getByText("Airtel Money. You approve the payment on this phone."),
  ).toBeVisible();
  await form.getByRole("button", { name: "Pay K450" }).click();

  const pending = page.getByTestId("billing-pending");
  await expect(pending).toContainText("Approve K450 on the phone ending 567", {
    timeout: APPROVAL,
  });
  await expectNoHorizontalScroll(page);

  // The mock approves; the tab notices by itself.
  await expect(page.getByText("Payment received").first()).toBeVisible({ timeout: APPROVAL });
  await expect(summary).toContainText("Starter, paid until", { timeout: APPROVAL });
  const row = page.locator("[data-payment-row]").first();
  await expect(row).toContainText(/INV-\d{4}-0001/);
  await expect(row).toContainText("Paid");
  await expect(row).toContainText("K450");
  await expect(row).toContainText("Airtel Money ending 567");

  const saved = await db.organisation.findUniqueOrThrow({ where: { id: org.id } });
  expect(saved.status).toBe("ACTIVE");
  expect(saved.plan).toBe("STARTER");
  expect(saved.paidUntil?.getTime()).toBeGreaterThan(saved.trialEndsAt!.getTime());

  // Reload: the same state is read back.
  await page.reload();
  await expect(summary).toContainText("Starter, paid until");
});

test("after the trial a declined payment changes nothing and a paid one opens it again", async ({
  page,
}, testInfo) => {
  test.setTimeout(PAYMENT_TEST_TIMEOUT); // sign-up and two payments
  const id = unique(testInfo, "b");
  const company = `${id} Chongwe Dairy`;
  const org = await signUpCompany(page, id, company);
  await db.organisation.update({
    where: { id: org.id },
    data: { trialEndsAt: new Date(Date.now() - 86_400_000) },
  });

  // The banner offers paying.
  await page.goto("/dashboard");
  const banner = page.getByTestId("read-only-banner");
  await expect(banner).toBeVisible();
  await banner.getByRole("link", { name: "Pay for a plan" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=billing$/, { timeout: APPROVAL });
  await expect(page.getByTestId("billing-summary")).toContainText("The free trial has ended");

  // Declined on the phone (the sandbox's failing number): still read-only.
  const form = page.getByRole("form", { name: "Pay for a plan" });
  await form.getByLabel("Mobile money number").fill("0977000002");
  await form.getByRole("button", { name: /^Pay K/ }).click();
  await expect(page.getByTestId("billing-pending")).toBeVisible({ timeout: APPROVAL });
  await expect(page.getByText(/declined/).first()).toBeVisible({ timeout: APPROVAL });
  await expect(page.locator("[data-payment-row]").first()).toContainText("Failed", {
    timeout: APPROVAL,
  });
  expect((await db.organisation.findUniqueOrThrow({ where: { id: org.id } })).status).toBe(
    "TRIALING",
  );
  await expect(page.getByTestId("read-only-banner")).toBeVisible();

  // Paid: full use at once.
  await form.getByLabel("Mobile money number").fill("0961234567");
  await form.getByRole("button", { name: /^Pay K/ }).click();
  await expect(page.getByText("Payment received").first()).toBeVisible({ timeout: APPROVAL });
  await expect(page.getByTestId("read-only-banner")).toHaveCount(0, { timeout: APPROVAL });
  await expect(page.locator("[data-payment-row]")).toHaveCount(2);
  expect((await db.organisation.findUniqueOrThrow({ where: { id: org.id } })).status).toBe(
    "ACTIVE",
  );
  await expectNoHorizontalScroll(page);
});
