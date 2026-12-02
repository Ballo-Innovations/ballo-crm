import bcrypt from "bcryptjs";
import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// First-run audit: a new user on an empty workspace hit dead ends. A rep in a team of their own
// sees no accounts, which is the empty workspace even on the seeded CI database.
const TAG = `e2e-fr-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "First-run!2026";
const emails: string[] = [];

async function newRep(project: string) {
  const email = `${TAG}-${project}@test.local`;
  await db.user.create({
    data: {
      email,
      name: `New Rep ${project}`,
      password: await bcrypt.hash(PASSWORD, 10),
      lastOrganisationId: DEMO_ORG_ID,
      memberships: {
        create: { organisationId: DEMO_ORG_ID, role: "REP", teamId: `${TAG}-${project}` },
      },
    },
  });
  emails.push(email);
  return email;
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 30_000 });
}

test.afterAll(async () => {
  await db.user.deleteMany({ where: { email: { in: emails } } });
  await db.$disconnect();
});

test("with no accounts, Accounts and New opportunity point to adding a lead", async ({
  page,
}, info) => {
  await signInAs(page, await newRep(info.project.name));

  await page.goto("/accounts");
  await expect(page.getByText("No accounts yet")).toBeVisible();
  await page.getByRole("button", { name: "Add a lead" }).click();
  await expect(page).toHaveURL(/\/leads\?open=new/);
  await expect(page.getByRole("dialog", { name: "New lead" })).toBeVisible();

  await page.goto("/pipeline?open=new");
  const dialog = page.getByRole("dialog", { name: "New opportunity" });
  await expect(dialog.getByTestId("no-accounts")).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Account" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add a lead" }).click();
  await expect(page).toHaveURL(/\/leads\?open=new/);
});

test("a manager or admin can give a new lead an owner; a rep cannot", async ({ page }, info) => {
  await signIn(page); // the seeded admin
  await page.goto("/leads?open=new");
  const owner = page.getByRole("dialog", { name: "New lead" }).getByLabel("Owner");
  await expect(owner).toBeVisible();
  await expect(owner.locator("option", { hasText: "Unassigned" })).toHaveCount(1);
  expect(await owner.locator("option").count()).toBeGreaterThan(1);

  await page.context().clearCookies();
  await signInAs(page, await newRep(`${info.project.name}-b`));
  await page.goto("/leads?open=new");
  await expect(page.getByRole("dialog", { name: "New lead" }).getByLabel("Owner")).toHaveCount(0);
});

test("the bell opens the notifications panel, which links to the insights feed", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/dashboard");
  // The bell became the notifications panel (e2e/notifications.spec.ts covers its contents).
  await page.getByRole("button", { name: /^Notifications/ }).click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await panel.getByRole("link", { name: "Open the insights feed" }).click();
  await expect(page).toHaveURL(/\/intelligence/);
});

test("phones get a Quick add button in the top bar", async ({ page }, info) => {
  test.skip(!info.project.name.startsWith("mobile"), "desktop has the labelled Quick add pill");
  await signIn(page);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Quick add" }).click();
  // It opens the Quick add menu of create actions.
  await expect(page.getByRole("menuitem", { name: "New lead" })).toBeVisible();
});
