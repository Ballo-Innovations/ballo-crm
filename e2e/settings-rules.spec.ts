import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signInWait } from "./helpers";

// E12-20: Settings, Recommendations. Each test works in an organisation of its own (a bakery
// with its own two products), so the demo organisation's rules are left alone.
const RUN = `e2err${Date.now().toString(36)}`;

test.afterAll(async () => {
  const orgs = await db.organisation.findMany({
    where: { name: { startsWith: RUN } },
    select: { id: true },
  });
  const inOrgs = { where: { organisationId: { in: orgs.map((o) => o.id) } } };
  await db.recommendation.deleteMany(inOrgs);
  await db.recommendationRule.deleteMany(inOrgs);
  await db.subscription.deleteMany(inOrgs);
  await db.account.deleteMany(inOrgs);
  await db.product.deleteMany(inOrgs);
  await db.auditLog.deleteMany(inOrgs);
  await db.aiArtifact.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

async function newBakery(testInfo: { project: { name: string }; retry: number }) {
  const id = `${RUN}${testInfo.project.name.replace(/[^a-z0-9]/g, "")}${testInfo.retry}`;
  const seeded = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const org = await db.organisation.create({
    data: {
      name: `${id} Lusaka Bakery`,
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
  await db.product.createMany({
    data: [
      {
        organisationId: org.id,
        code: "BREAD",
        name: "Daily bread",
        category: "Bakery",
        listPrice: 1_200_000,
      },
      {
        organisationId: org.id,
        code: "CAKE",
        name: "Celebration cakes",
        category: "Bakery",
        listPrice: 800_000,
      },
    ],
  });
  const hotel = await db.account.create({
    data: {
      organisationId: org.id,
      name: `${id} Kafue Hotel`,
      sector: "RETAIL",
      ownerId: admin.id,
    },
  });
  await db.subscription.create({
    data: {
      organisationId: org.id,
      accountId: hotel.id,
      productCode: "BREAD",
      annualValue: 1,
      startDate: new Date("2026-01-01T00:00:00Z"),
    },
  });
  return { org, admin, hotel };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test("an admin adds, edits and switches off a rule, and Account 360 follows", async ({
  page,
}, testInfo) => {
  test.slow();
  const { org, admin, hotel } = await newBakery(testInfo);
  await signInAs(page, admin.email);

  // A new organisation has no rules: Account 360 says why it recommends nothing.
  await page.goto(`/accounts?open=${hotel.id}`);
  await expect(page.getByTestId("recommendations-empty")).toContainText(
    "no recommendation rules switched on",
  );

  // Settings, Recommendations through the normal navigation.
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Recommendations" }).click();
  await expect(page).toHaveURL(/tab=rules/);
  await expect(page.getByRole("heading", { name: "No recommendation rules yet" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Add a rule: an empty reason and an out-of-range probability are refused next to the fields.
  await page.getByRole("button", { name: "Add a rule" }).first().click();
  const form = page.getByRole("form", { name: "New rule" });
  await form.getByLabel("Recommend", { exact: true }).selectOption("CAKE");
  await form.getByTestId("rule-has").getByText("Daily bread").click();
  await form.getByLabel("Base probability (%)").fill("99");
  await form.getByRole("button", { name: "Add rule" }).click();
  await expect(form.getByText("Use a probability between 5% and 95%.")).toBeVisible();
  await expect(form.getByText("Say why, in a few words.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await form.getByLabel("Base probability (%)").fill("30");
  await form.getByLabel("Reason shown to reps").fill("Bread buyers order cakes for events");
  await form.getByRole("button", { name: "Add rule" }).click();
  await expect(
    page.getByText("Rule 1 · Bread buyers order cakes for events").first(),
  ).toBeVisible();
  await expect(
    db.recommendationRule.findFirst({ where: { organisationId: org.id, number: 1 } }),
  ).resolves.toMatchObject({ recommend: "CAKE", has: ["BREAD"], probability: 0.3 });

  // Account 360 shows the organisation's own recommendation, probability and reason.
  await page.goto(`/accounts?open=${hotel.id}`);
  const card = page.getByTestId("recommendation-card");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Celebration cakes");
  await expect(card.getByTestId("recommendation-probability")).toHaveText("30%");
  await expect(card).toContainText("Bread buyers order cakes for events");

  // Edit it, then switch it off: Account 360 goes back to the honest empty state.
  await page.goto("/settings?tab=rules");
  await page.getByText("Rule 1 · Bread buyers order cakes for events").first().click();
  const edit = page.getByRole("form", { name: "Edit rule 1" });
  await edit.getByLabel("Base probability (%)").fill("45");
  await edit.getByRole("button", { name: "Save rule" }).click();
  await expect(edit).toHaveCount(0);
  await expect(
    db.recommendationRule.findFirst({ where: { organisationId: org.id, number: 1 } }),
  ).resolves.toMatchObject({ probability: 0.45 });

  await page.getByText("Rule 1 · Bread buyers order cakes for events").first().click();
  await page.getByRole("switch", { name: "This rule is on" }).click();
  await expect(page.getByRole("switch", { name: "This rule is off" })).toBeVisible();
  await page.goto(`/accounts?open=${hotel.id}`);
  await expect(page.getByTestId("recommendations-empty")).toBeVisible();
});
