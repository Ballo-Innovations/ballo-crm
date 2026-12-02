import { createHash, randomBytes } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { DEMO_ORG_ID, db } from "./db";
import { expectNoHorizontalScroll, signInWait } from "./helpers";

// Self-service password reset: request a link, read it from the email the app logged in
// IntegrationLog (mock email adapter), set a new password, sign in with it. Each project uses a
// person of its own, so the seeded admin's password never changes.
const OLD = "Old-password-123";
const NEW = "Brand-new-pass-456";

async function makeUser(tag: string) {
  const email = `e2e-reset-${tag}-${Date.now().toString(36)}@test.local`;
  // A known bcrypt hash would tie the spec to a cost; sign-up's hash function is server-only,
  // so the user is created with an unusable hash and the reset itself proves the change.
  const user = await db.user.create({
    data: {
      email,
      name: "Reset Tester",
      password: "x",
      lastOrganisationId: DEMO_ORG_ID,
      memberships: { create: { organisationId: DEMO_ORG_ID, role: "REP" } },
    },
  });
  return { id: user.id, email };
}

/** The reset link from the newest email the app sent to `email`. */
async function linkFromLog(email: string): Promise<string> {
  let link: string | null = null;
  await expect
    .poll(
      async () => {
        const rows = await db.integrationLog.findMany({
          where: { adapter: "EMAIL", organisationId: DEMO_ORG_ID },
          orderBy: { at: "desc" },
          take: 20,
        });
        const row = rows.find((r) => JSON.stringify(r.payload).includes(email));
        link =
          /\/reset-password\/[A-Za-z0-9_-]+/.exec(JSON.stringify(row?.payload ?? ""))?.[0] ?? null;
        return link;
      },
      { timeout: 15_000 },
    )
    .not.toBeNull();
  return link!;
}

async function requestLink(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status").filter({ hasText: "we've sent it a link" })).toBeVisible();
}

test("a person resets a forgotten password by email and signs in with the new one", async ({
  page,
}, info) => {
  // Request, reset and sign in: several server round trips and a cold sign-in.
  test.slow();
  const user = await makeUser(info.project.name);
  try {
    await requestLink(page, user.email);
    await expectNoHorizontalScroll(page);
    const link = await linkFromLog(user.email);

    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1, name: "New password" })).toBeVisible();
    await expectNoHorizontalScroll(page);

    // The app's password rules and a matching confirmation.
    await page.getByLabel("New password", { exact: true }).fill("short");
    await page.getByLabel("Confirm new password").fill("short");
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
    await page.getByLabel("New password", { exact: true }).fill(NEW);
    await page.getByLabel("Confirm new password").fill(`${NEW}x`);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.getByText("The two passwords don't match.")).toBeVisible();

    await page.getByLabel("New password", { exact: true }).fill(NEW);
    await page.getByLabel("Confirm new password").fill(NEW);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page).toHaveURL(/\/login\?reset=done$/);
    await expect(page.getByRole("status").filter({ hasText: "Password changed" })).toBeVisible();

    await page.getByLabel("Work email").fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(NEW);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });

    // The link works once.
    await page.context().clearCookies();
    await page.goto(link);
    await expect(page.getByText("This link has already been used")).toBeVisible();
    await page.getByRole("link", { name: "Request a new link" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
  } finally {
    await db.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await db.membership.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
});

test("an unknown email gets the same confirmation and no email", async ({ page }, info) => {
  const email = `e2e-nobody-${info.project.name}-${Date.now().toString(36)}@test.local`;
  await requestLink(page, email);
  const rows = await db.integrationLog.findMany({
    where: { adapter: "EMAIL" },
    orderBy: { at: "desc" },
    take: 50,
  });
  expect(rows.some((r) => JSON.stringify(r.payload).includes(email))).toBe(false);
});

test("an invalid or expired link says so and offers a new one", async ({ page }) => {
  await page.goto("/reset-password/not-a-real-token-at-all");
  await expect(page.getByText("This link isn't valid")).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new link" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  const user = await makeUser(`exp-${Date.now().toString(36)}`);
  const token = randomBytes(32).toString("base64url");
  try {
    await db.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await page.goto(`/reset-password/${token}`);
    await expect(page.getByText("This link has expired")).toBeVisible();
    await page.getByRole("link", { name: "Request a new link" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
  } finally {
    await db.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await db.membership.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
});

test("the forgot form asks for a valid email", async ({ page }) => {
  await page.goto("/forgot-password");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Enter a valid email, like name@company.zm.")).toBeVisible();
});
