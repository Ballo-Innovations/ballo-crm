import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { expectNoHorizontalScroll, signInWait } from "./helpers";

// E12-11: once the free trial has ended, an organisation that is not ACTIVE is read-only.
// Members still sign in and read; every change is refused with the way to continue; admins see
// a banner; making the organisation ACTIVE restores everything at once. Each test signs up its
// own company.
const RUN = `e2etr${Date.now().toString(36)}`;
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

/** A company signed up through the form and already past onboarding; returns its id and slug. */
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

const endTrial = (id: string) =>
  db.organisation.update({
    where: { id },
    data: { status: "TRIALING", trialEndsAt: new Date(Date.now() - 86_400_000) },
  });

async function addUser(page: Page, name: string, email: string) {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(async () => {
    await page.getByRole("button", { name: "Add user" }).first().click();
    await expect(page.getByRole("form", { name: "New user" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const form = page.getByRole("form", { name: "New user" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Work email").fill(email);
  await form.getByLabel("First password").fill(PASSWORD);
  await form.getByRole("button", { name: "Add user" }).click();
}

test("after the trial an organisation is read-only until it is made active", async ({
  page,
  browser,
}, testInfo) => {
  test.slow(); // sign-up, two states of the same organisation, and a second person's sign-in
  const id = unique(testInfo);
  const company = `${id} Kafue Foods`;
  const org = await signUpCompany(page, id, company);

  // During the trial: no banner, and changes go through.
  await page.goto("/dashboard");
  await expect(page.getByTestId("read-only-banner")).toHaveCount(0);
  const memberEmail = `${id}rep@test.local`;
  await addUser(page, "Lombe Tembo", memberEmail);
  await expect(page.getByText("User added", { exact: true })).toBeVisible();

  // The trial ends.
  await endTrial(org.id);
  await page.goto("/dashboard");
  const banner = page.getByTestId("read-only-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("The free trial ended on");
  await expect(banner).toContainText(`${company} is read-only`);
  // E12-10: the way to continue is paying, in Settings, Billing.
  await expect(banner).toContainText("Pay for a plan to keep working");
  await expectNoHorizontalScroll(page);
  const way = banner.getByRole("link", { name: "Pay for a plan" });
  await expect(way).toHaveAttribute("href", "/settings?tab=billing");

  // The sidebar says so too (a drawer on a phone).
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) {
    await menu.click();
    await expect(page.getByTestId("organisation")).toContainText("Trial ended");
    await page.getByRole("button", { name: "Close menu" }).click();
  } else {
    await expect(page.getByTestId("organisation")).toContainText("Trial ended");
  }

  // Reading still works, in the app and through the API.
  await page.goto("/settings");
  await expect(page.locator("[data-user-name]:visible", { hasText: "Lombe Tembo" })).toBeVisible();
  await expect(page.getByTestId("read-only-banner")).toBeVisible();
  const read = await page.request.get("/api/v1/leads");
  expect(read.status()).toBe(200);

  // A change is refused, with the reason and the way to continue.
  await addUser(page, "Mwila Zulu", `${id}second@test.local`);
  await expect(
    page.getByText(/This organisation is read-only: its free trial has ended/),
  ).toBeVisible();
  expect(await db.user.count({ where: { email: `${id}second@test.local` } })).toBe(0);
  const write = await page.request.post("/api/v1/leads", {
    data: {
      company: `${id} Lead Co`,
      contactName: "Ruth Phiri",
      email: `${id}lead@test.local`,
      phone: "",
      sector: "RETAIL",
      source: "Website",
      status: "NEW",
      notes: "",
    },
  });
  expect(write.status()).toBe(403);
  expect((await write.json()).error).toMatchObject({
    code: "FORBIDDEN",
    message: expect.stringContaining("/settings?tab=billing"),
  });
  expect(await db.lead.count({ where: { organisationId: org.id } })).toBe(0);

  // Its public enquiry form is closed, and says so.
  const visitor = await browser.newPage();
  await visitor.goto(`/enquiry?org=${org.slug}`);
  await expect(
    visitor.getByRole("heading", { name: "This form is not taking enquiries at the moment" }),
  ).toBeVisible();
  await expect(visitor.getByLabel("Work email")).toHaveCount(0);
  await expectNoHorizontalScroll(visitor);

  // The way to continue is BalloCRM's own form, which is open.
  await visitor.goto("/enquiry");
  await expect(visitor.getByRole("heading", { name: "Talk to our team" })).toBeVisible();
  await expect(visitor.getByLabel("Work email")).toBeVisible();
  await visitor.close();

  // Someone who is not an admin is told to ask one, and gets no link.
  const member = await browser.newPage();
  await member.goto("/login");
  await member.getByLabel("Work email").fill(memberEmail);
  await member.getByLabel("Password").fill(PASSWORD);
  await member.getByRole("button", { name: "Sign in" }).click();
  await member.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
  const theirs = member.getByTestId("read-only-banner");
  await expect(theirs).toContainText("ask an admin to pay for a plan");
  await expect(theirs.getByRole("link")).toHaveCount(0);
  await expectNoHorizontalScroll(member);
  await member.close();

  // Made active (the platform console today, a payment later): full use, at once.
  await db.organisation.update({ where: { id: org.id }, data: { status: "ACTIVE" } });
  await page.goto("/dashboard");
  await expect(page.getByTestId("read-only-banner")).toHaveCount(0);
  await addUser(page, "Mwila Zulu", `${id}second@test.local`);
  await expect(page.getByText("User added", { exact: true })).toBeVisible();
});
