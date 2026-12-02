import { expect, test, type Page } from "@playwright/test";

import { db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signInWait } from "./helpers";

// E12-18: Settings, Pipeline stages. Stage names show on every screen, so each test works in an
// organisation of its own and leaves the demo organisation's stages alone.
const RUN = `e2est${Date.now().toString(36)}`;

test.afterAll(async () => {
  const orgs = await db.organisation.findMany({
    where: { name: { startsWith: RUN } },
    select: { id: true },
  });
  const inOrgs = { where: { organisationId: { in: orgs.map((o) => o.id) } } };
  await db.notification.deleteMany(inOrgs);
  await db.scoreHistory.deleteMany(inOrgs);
  await db.recommendation.deleteMany(inOrgs);
  await db.insight.deleteMany(inOrgs);
  await db.opportunity.deleteMany(inOrgs);
  await db.account.deleteMany(inOrgs);
  await db.auditLog.deleteMany(inOrgs);
  await db.pipelineStage.deleteMany(inOrgs);
  await db.membership.deleteMany(inOrgs);
  await db.organisation.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

/** An organisation that finished onboarding with the standard stages, an admin and a rep. */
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
  const member = (suffix: string, role: "ADMIN" | "REP") =>
    db.user.create({
      data: {
        email: `${id}${suffix}@test.local`,
        name: `${id} ${suffix}`,
        password: seeded.password,
        lastOrganisationId: org.id,
        memberships: { create: { organisationId: org.id, role } },
      },
    });
  const admin = await member("admin", "ADMIN");
  const rep = await member("rep", "REP");
  return { org, admin, rep };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

/** Save, read the confirmation and accept it. */
async function saveAndConfirm(page: Page) {
  await page.getByRole("button", { name: "Save stages" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Save these pipeline stages?" });
  await expect(dialog).toContainText("Every open deal will be rescored");
  await dialog.getByRole("button", { name: "Save and rescore" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

test("an admin renames a stage, is held to each rule next to its field, and cannot switch off a stage that holds deals", async ({
  page,
}, testInfo) => {
  test.slow();
  const { org, admin } = await newOrganisation(testInfo);
  await signInAs(page, admin.email);

  // Through the normal navigation (the sidebar is a drawer on a phone).
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Pipeline stages" }).click();
  await expect(page).toHaveURL(/tab=stages/);
  await expect(page.getByRole("heading", { level: 2, name: "Pipeline stages" })).toBeVisible();

  // First visit: the six standard stages, said to be the standard ones, and nothing to save.
  await expect(page.getByTestId("stages-standard")).toBeVisible();
  const row = (stage: string) => page.getByTestId(`stage-${stage}`);
  await expect(page.getByTestId(/^stage-[A-Z_]+$/)).toHaveCount(6);
  await expect(row("QUALIFY").getByRole("textbox")).toHaveValue("Qualify");
  await expect(row("QUALIFY").getByRole("spinbutton")).toHaveValue("10");
  await expect(row("QUALIFY").getByRole("switch")).toBeChecked();
  await expect(row("CLOSED_WON")).toContainText("100% (won)");
  await expect(page.getByRole("button", { name: "Save stages" })).toBeDisabled();
  await expectNoHorizontalScroll(page);

  // Happy path: rename, re-weight, confirm.
  await row("QUALIFY").getByRole("textbox").fill("New enquiry");
  await row("QUALIFY").getByRole("spinbutton").fill("5");
  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await page.getByRole("button", { name: "Save stages" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Save these pipeline stages?" });
  await expect(dialog).toContainText("Every open deal will be rescored");
  await expect(dialog).toContainText("You have no open deals yet");
  await expectNoHorizontalScroll(page);
  // Cancel keeps the edit and saves nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await db.pipelineStage.count({ where: { organisationId: org.id } })).toBe(0);
  await saveAndConfirm(page);
  await expect(page.getByText("Pipeline stages saved")).toBeVisible();
  await expect(page.getByTestId("stages-standard")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save stages" })).toBeDisabled();
  expect(
    await db.pipelineStage.findFirst({ where: { organisationId: org.id, stage: "QUALIFY" } }),
  ).toMatchObject({ name: "New enquiry", probability: 0.05, enabled: true });
  expect(
    await db.auditLog.count({ where: { organisationId: org.id, entity: "PipelineStage" } }),
  ).toBe(1);

  // Wrong input: a name two stages share is refused next to both names.
  await row("DISCOVER").getByRole("textbox").fill("new enquiry");
  await saveAndConfirm(page);
  const same = "Give each stage a different name.";
  await expect(page.getByTestId("stage-QUALIFY-name-error")).toHaveText(same);
  await expect(page.getByTestId("stage-DISCOVER-name-error")).toHaveText(same);
  await expect(row("QUALIFY").getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
  await expectNoHorizontalScroll(page);
  // Editing the field clears its own message; the other stays until it is fixed or discarded.
  await row("DISCOVER").getByRole("textbox").fill("Discovery");
  await expect(page.getByTestId("stage-DISCOVER-name-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(row("DISCOVER").getByRole("textbox")).toHaveValue("Discover");
  await expect(page.getByTestId("stage-QUALIFY-name-error")).toHaveCount(0);

  // Empty input: no name, no probability.
  await row("PROPOSE").getByRole("textbox").fill("");
  await row("NEGOTIATE").getByRole("spinbutton").fill("");
  await saveAndConfirm(page);
  await expect(page.getByTestId("stage-PROPOSE-name-error")).toHaveText("Give the stage a name.");
  await expect(page.getByTestId("stage-NEGOTIATE-probability-error")).toBeVisible();
  await page.getByRole("button", { name: "Discard changes" }).click();

  // A later stage less likely to win than an earlier one, next to its probability.
  await row("PROPOSE").getByRole("spinbutton").fill("20");
  await saveAndConfirm(page);
  await expect(page.getByTestId("stage-PROPOSE-probability-error")).toHaveText(
    "A later stage cannot be less likely to win than an earlier one.",
  );
  await page.getByRole("button", { name: "Discard changes" }).click();

  // Fewer than two open stages in use, next to the switches that are off.
  for (const stage of ["DISCOVER", "PROPOSE", "NEGOTIATE"]) {
    await row(stage).getByRole("switch").click();
  }
  await saveAndConfirm(page);
  await expect(page.getByTestId("stage-PROPOSE-enabled-error")).toHaveText(
    "Keep at least two open stages in use.",
  );
  await page.getByRole("button", { name: "Discard changes" }).click();
  // Nothing refused was saved.
  expect(await db.pipelineStage.count({ where: { organisationId: org.id, enabled: false } })).toBe(
    0,
  );

  // A stage that holds an open deal says why it cannot be switched off.
  const account = await db.account.create({
    data: {
      organisationId: org.id,
      name: `${org.name} customer`,
      sector: "RETAIL",
      ownerId: admin.id,
    },
  });
  await db.opportunity.create({
    data: {
      organisationId: org.id,
      name: `${org.name} racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 5_000_000,
      stage: "PROPOSE",
      closeDate: new Date("2027-03-31"),
    },
  });
  await page.reload();
  await expect(page.getByTestId("stage-PROPOSE-locked")).toContainText(
    "Holds 1 open deal, so it cannot be switched off.",
  );
  await expect(row("PROPOSE").getByRole("switch")).toBeDisabled();
  await expect(row("DISCOVER").getByRole("switch")).toBeEnabled();
  await expectNoHorizontalScroll(page);

  // Switching off an empty stage is allowed, and the confirmation counts the deals to rescore.
  await row("DISCOVER").getByRole("switch").click();
  await page.getByRole("button", { name: "Save stages" }).click();
  await expect(dialog).toContainText("Every open deal will be rescored");
  await expect(dialog).toContainText("1 deal now");
  await dialog.getByRole("button", { name: "Save and rescore" }).click();
  await expect(page.getByText("Pipeline stages saved. 1 open deal rescored.")).toBeVisible({
    timeout: 30_000,
  });

  // Saved for good, and the rest of the app uses it: the board has the new name and no Discover.
  await page.reload();
  await expect(row("QUALIFY").getByRole("textbox")).toHaveValue("New enquiry");
  await expect(row("DISCOVER").getByRole("switch")).not.toBeChecked();
  await page.goto("/pipeline");
  await expect(page.getByText("New enquiry").locator("visible=true").first()).toBeVisible();
  await expect(page.getByText("Discover", { exact: true })).toHaveCount(0);
});

test("someone who is not an admin cannot open the stage settings", async ({ page }, testInfo) => {
  const { rep } = await newOrganisation({
    project: { name: `${testInfo.project.name}rep` },
    retry: testInfo.retry,
  });
  await signInAs(page, rep.email);
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);

  const response = await page.goto("/settings?tab=stages");
  expect(response?.status()).toBe(403);
  await expect(page.getByRole("link", { name: "Pipeline stages" })).toHaveCount(0);
  await expect(page.getByTestId("stage-QUALIFY")).toHaveCount(0);
});
