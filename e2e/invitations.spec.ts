import { createHash, randomBytes } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db, DEMO_ORG_ID, demoMembership } from "./db";
import { expectNoHorizontalScroll, signIn, signInWait } from "./helpers";

// E12-13: an admin invites an email from Settings > Users; the person opens the emailed link and
// joins, as a new person (name and password) or with the account they already have. Each test
// makes its own people and removes them afterwards.
const RUN = `e2einv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "long-enough-1";
const DAY = 86_400_000;

test.afterAll(async () => {
  const people = { email: { startsWith: RUN } };
  const invites = await db.invite.findMany({ where: people, select: { id: true } });
  await db.auditLog.deleteMany({
    where: { entity: "Invite", entityId: { in: invites.map((i) => i.id) } },
  });
  await db.auditLog.deleteMany({ where: { actor: people } });
  await db.invite.deleteMany({ where: people });
  await db.integrationLog.deleteMany({
    where: {
      organisationId: DEMO_ORG_ID,
      payload: { path: ["request", "email", "to"], string_starts_with: RUN },
    },
  });
  await db.membership.deleteMany({ where: { user: people } });
  await db.organisation.deleteMany({ where: { name: { startsWith: RUN } } });
  await db.user.deleteMany({ where: people });
  await db.$disconnect();
});

const unique = (info: { project: { name: string }; retry: number; repeatEachIndex: number }) =>
  `${RUN}-${info.project.name.replace(/[^a-z0-9]/g, "")}${info.repeatEachIndex}${info.retry}`;

/** An invitation to the demo organisation, as the app stores it: only the token's hash. */
async function seedInvite(
  email: string,
  opts: { expiresInDays?: number; role?: "REP" | "LEGAL" } = {},
) {
  const token = randomBytes(32).toString("base64url");
  await db.invite.create({
    data: {
      organisationId: DEMO_ORG_ID,
      email,
      role: opts.role ?? "REP",
      token: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + (opts.expiresInDays ?? 7) * DAY),
    },
  });
  return token;
}

const demoOrgName = async () =>
  (await db.organisation.findUniqueOrThrow({ where: { id: DEMO_ORG_ID } })).name;

/** The link in the last invitation email sent to this address, read from the integration log. */
async function emailedLink(email: string): Promise<string | null> {
  const row = await db.integrationLog.findFirst({
    where: {
      organisationId: DEMO_ORG_ID,
      adapter: "EMAIL",
      payload: { path: ["request", "email", "to"], equals: email },
    },
    orderBy: { at: "desc" },
  });
  const text = JSON.stringify(row?.payload ?? "");
  return /\/invite\/[A-Za-z0-9_-]+/.exec(text)?.[0] ?? null;
}

async function openInviteForm(page: Page) {
  await expect(async () => {
    await page.getByRole("button", { name: "Invite by email" }).first().click();
    await expect(page.getByRole("form", { name: "Invite by email" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  return page.getByRole("form", { name: "Invite by email" });
}

test("an admin invites by email, sees it pending, sends it again and revokes it", async ({
  page,
}, info) => {
  test.slow();
  const email = `${unique(info)}-a@test.local`;
  await signIn(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /Pending invitations/ })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Empty and wrong input are refused next to the field; nothing is sent.
  const form = await openInviteForm(page);
  await form.getByRole("button", { name: "Send invitation" }).click();
  await expect(form.getByText("Enter a valid email, like name@company.zm.")).toBeVisible();
  await form.getByLabel("Work email").fill("not-an-email");
  await form.getByRole("button", { name: "Send invitation" }).click();
  await expect(form.getByText("Enter a valid email, like name@company.zm.")).toBeVisible();
  // Someone who is already here cannot be invited.
  await form.getByLabel("Work email").fill("admin@compass.zm");
  await form.getByRole("button", { name: "Send invitation" }).click();
  await expect(form.getByText("Someone here already uses this email.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await form.getByLabel("Work email").fill(email);
  await form.getByLabel("Team (optional)").fill("north");
  await form.getByRole("radio", { name: "Manager" }).click();
  await form.getByRole("button", { name: "Send invitation" }).click();

  const sent = page.getByText(`Invitation sent to ${email}`, { exact: true });
  const failed = page.getByText(/couldn't be sent/);
  await expect(sent.or(failed).first()).toBeVisible({ timeout: 30_000 });
  if (await failed.isVisible()) {
    // Without the email service the admin is told, and nothing is left behind.
    expect(await db.invite.count({ where: { email } })).toBe(0);
    return;
  }

  const row = page.locator(`[data-invite-email="${email}"]`);
  await expect(row).toBeVisible();
  await expect(row).toContainText("Manager");
  await expect(row).toContainText("Link works until");
  await expect(row).toContainText("Team north");
  await expectNoHorizontalScroll(page);
  const first = await db.invite.findFirstOrThrow({ where: { email } });
  expect(first).toMatchObject({ organisationId: DEMO_ORG_ID, role: "MANAGER", teamId: "north" });
  const firstLink = await emailedLink(email);
  expect(firstLink).not.toBeNull();
  // Only the hash is stored: the link's token is not in the Invite table.
  expect(firstLink).not.toContain(first.token);

  // The same email cannot be invited twice.
  const again = await openInviteForm(page);
  await again.getByLabel("Work email").fill(email);
  await again.getByRole("button", { name: "Send invitation" }).click();
  await expect(again.getByText(/already has an invitation/)).toBeVisible();
  await again.getByRole("button", { name: "Cancel" }).click();

  // Sending again emails a new link; the first one stops working.
  await row.getByRole("button", { name: `Send again to ${email}` }).click();
  await expect(page.getByText(`Invitation sent again to ${email}`, { exact: true })).toBeVisible();
  await expect.poll(async () => await emailedLink(email)).not.toBe(firstLink);
  const guest = await page.context().browser()!.newPage();
  await guest.goto(firstLink!);
  await expect(guest.getByRole("heading", { name: "This invitation isn't valid" })).toBeVisible();
  const secondLink = (await emailedLink(email))!;
  await guest.goto(secondLink);
  await expect(
    guest.getByRole("heading", { level: 1, name: `Join ${await demoOrgName()}` }),
  ).toBeVisible();

  // Revoke: gone from the list, and the link is refused.
  await row.getByRole("button", { name: `Revoke invitation for ${email}` }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(email);
  await confirm.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Invitation revoked", { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(await db.invite.count({ where: { email } })).toBe(0);
  await guest.reload();
  await expect(guest.getByRole("heading", { name: "This invitation isn't valid" })).toBeVisible();
  await guest.close();
});

test("a new person opens the link, sets a name and password, and lands in the organisation", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const email = `${unique(info)}-new@test.local`;
  const token = await seedInvite(email);
  const orgName = await demoOrgName();

  await page.goto(`/invite/${token}`);
  await expect(page.getByRole("heading", { level: 1, name: `Join ${orgName}` })).toBeVisible();
  await expect(page.getByText(email).first()).toBeVisible();
  await expect(page.getByText("Sales rep")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Empty, then a password that is too short: refused next to the fields.
  const form = page.getByRole("form", { name: "Accept invitation" });
  await form.getByRole("button", { name: `Join ${orgName}` }).click();
  await expect(form.getByText("Enter your name.")).toBeVisible();
  await expect(form.getByText("Use at least 10 characters.")).toBeVisible();
  await form.getByLabel("Your name").fill("Lombe Tembo");
  await form.getByLabel("Password").fill("short");
  await form.getByRole("button", { name: `Join ${orgName}` }).click();
  await expect(form.getByText("Use at least 10 characters.")).toBeVisible();
  await expect(form.getByLabel("Your name")).toHaveValue("Lombe Tembo");
  await expectNoHorizontalScroll(page);
  expect(await db.user.count({ where: { email } })).toBe(0);

  await form.getByLabel("Password").fill(PASSWORD);
  await form.getByRole("button", { name: `Join ${orgName}` }).click();
  await page.waitForURL(/\/dashboard/, { timeout: signInWait() });

  expect(await demoMembership(email)).toMatchObject({ role: "REP", active: true });
  const user = await db.user.findUniqueOrThrow({ where: { email } });
  expect(user.name).toBe("Lombe Tembo");
  expect((await db.invite.findFirstOrThrow({ where: { email } })).acceptedAt).not.toBeNull();

  // The link works once.
  const other = await browser.newPage();
  await other.goto(`/invite/${token}`);
  await expect(
    other.getByRole("heading", { name: "This invitation has already been used" }),
  ).toBeVisible();
  await expect(other.getByRole("form", { name: "Accept invitation" })).toHaveCount(0);
  await expectNoHorizontalScroll(other);
  await other.close();
});

test("an existing account signs in to accept and keeps its name and password", async ({
  page,
}, info) => {
  test.slow();
  const id = unique(info);
  const email = `${id}-has@test.local`;
  const home = await db.organisation.create({
    data: {
      name: `${id} Home Co`,
      slug: `${id}-home`.toLowerCase(),
      status: "ACTIVE",
      plan: "STARTER",
      onboardedAt: new Date(),
    },
  });
  const person = await db.user.create({
    data: {
      email,
      name: "Chanda Mulenga",
      password: await bcrypt.hash(PASSWORD, 10),
      lastOrganisationId: home.id,
      memberships: { create: { organisationId: home.id, role: "ADMIN" } },
    },
  });
  const token = await seedInvite(email, { role: "LEGAL" });
  const orgName = await demoOrgName();

  // Signed out: the page asks them to sign in, and offers no password field.
  await page.goto(`/invite/${token}`);
  await expect(page.getByRole("heading", { level: 1, name: `Join ${orgName}` })).toBeVisible();
  await expect(page.getByText(/already has a .* account/)).toBeVisible();
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  await page.getByRole("link", { name: "Sign in to accept" }).click();
  await page.waitForURL(/\/login/);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  // Back on the invitation, signed in: one button, nothing to fill in.
  await page.waitForURL(new RegExp(`/invite/${token}`), { timeout: signInWait() });
  await expect(page.getByText(`You are signed in as ${email}.`)).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await page.getByRole("button", { name: `Join ${orgName}` }).click();
  await page.waitForURL(/\/dashboard/, { timeout: signInWait() });

  expect(await demoMembership(email)).toMatchObject({ role: "LEGAL", active: true });
  const after = await db.user.findUniqueOrThrow({ where: { id: person.id } });
  expect(after.name).toBe("Chanda Mulenga");
  expect(after.password).toBe(person.password);
  // They are now in the organisation that invited them.
  expect(after.lastOrganisationId).toBe(DEMO_ORG_ID);
  expect(await db.membership.count({ where: { userId: person.id } })).toBe(2);
});

test("a link that is wrong, expired or meant for someone else is refused", async ({
  page,
}, info) => {
  test.slow();
  await page.goto("/invite/not-a-real-token");
  await expect(page.getByRole("heading", { name: "This invitation isn't valid" })).toBeVisible();
  await expect(page.getByRole("form", { name: "Accept invitation" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  const email = `${unique(info)}-late@test.local`;
  const expired = await seedInvite(email, { expiresInDays: -1 });
  await page.goto(`/invite/${expired}`);
  await expect(page.getByRole("heading", { name: "This invitation has expired" })).toBeVisible();
  await expect(page.getByRole("form", { name: "Accept invitation" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Signed in as the admin, opening a link sent to another email.
  const other = `${unique(info)}-other@test.local`;
  const token = await seedInvite(other);
  await signIn(page);
  await page.goto(`/invite/${token}`);
  await expect(
    page.getByRole("heading", { name: "This invitation is for someone else" }),
  ).toBeVisible();
  await expect(page.getByRole("form", { name: "Accept invitation" })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  // Signing out from here comes back to the same invitation, now open to the invited person.
  await page.getByRole("button", { name: "Sign out and continue" }).click();
  await expect(page.getByRole("form", { name: "Accept invitation" })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page).toHaveURL(new RegExp(`/invite/${token}`));
  expect(await db.user.count({ where: { email: other } })).toBe(0);
});
