import { type Role } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signInWait } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// The top bar: the notification bell, Quick add and the palette's create actions.
// Each test signs in as its own user (password copied from the seeded admin), so the unread
// counts it checks are its own whatever runs in parallel.
const TAG = `e2entf${Date.now().toString(36)}`;
let seq = 0;

async function makeUser(role: Role): Promise<{ id: string; email: string }> {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const email = `${TAG}-${role.toLowerCase()}-${process.pid}-${seq++}@test.local`;
  const u = await db.user.create({
    data: {
      email,
      name: `${TAG} ${role}`,
      password: admin.password,
      lastOrganisationId: DEMO_ORG_ID,
      memberships: { create: { organisationId: DEMO_ORG_ID, role, teamId: null } },
    },
  });
  return { id: u.id, email };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test.afterAll(async () => {
  const users = await db.user.findMany({
    where: { email: { startsWith: TAG } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({ where: { actorId: { in: users.map((u) => u.id) } } });
  await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  await db.$disconnect();
});

test("the bell shows unread notifications, opens one and marks all read", async ({ page }) => {
  const me = await makeUser("MANAGER");
  await signInAs(page, me.email);
  await page.goto("/dashboard");

  // Nothing yet: no count, and the panel says so.
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName("Notifications");
  await expect(page.getByTestId("notification-badge")).toHaveCount(0);
  await bell.click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel.getByText("You're all caught up")).toBeVisible();
  await page.keyboard.press("Escape");

  await db.notification.createMany({
    data: [
      {
        userId: me.id,
        kind: "LEAD_ASSIGNED",
        title: `${TAG} New lead: Kafue Foods`,
        body: "It came in through email and was routed to you.",
        href: "/leads",
        createdAt: new Date(Date.now() - 5 * 60_000),
      },
      {
        userId: me.id,
        kind: "DEAL_STAGE_CHANGED",
        title: `${TAG} SD-WAN moved`,
        body: "Chanda Mwila moved it from Discover to Propose.",
        href: "/pipeline",
      },
      {
        userId: me.id,
        kind: "INSIGHT",
        title: `${TAG} old news`,
        body: "Read already.",
        readAt: new Date(),
      },
    ],
  });
  await page.reload();
  await expect(page.getByTestId("notification-badge")).toHaveText("2");
  await expect(bell).toHaveAccessibleName("Notifications, 2 unread");

  await bell.click();
  await expect(panel.getByText(`${TAG} SD-WAN moved`)).toBeVisible();
  await expect(panel.getByText("5 min ago")).toBeVisible();
  await expect(panel.locator("[data-unread]")).toHaveCount(2);
  await expectNoHorizontalScroll(page);

  // Opening one goes to its link and marks it read.
  await panel.getByRole("button", { name: /New lead: Kafue Foods/ }).click();
  await expect(page).toHaveURL(/\/leads$/);
  await expect(page.getByTestId("notification-badge")).toHaveText("1");
  await expect
    .poll(() => db.notification.count({ where: { userId: me.id, readAt: null } }))
    .toBe(1);

  await bell.click();
  await panel.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByTestId("notification-badge")).toHaveCount(0);
  await expect(panel.locator("[data-unread]")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("notification-badge")).toHaveCount(0);
});

test("Quick add opens the real create forms", async ({ page }) => {
  const me = await makeUser("MANAGER");
  await signInAs(page, me.email);
  await page.goto("/dashboard");

  await page.getByRole("button", { name: "Quick add" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "New lead",
    "New account",
    "New opportunity",
    "Log engagement",
  ]);
  await menu.getByRole("menuitem", { name: "New lead" }).click();
  await expect(page).toHaveURL(/\/leads\?open=new/);
  await expect(page.getByRole("dialog", { name: "New lead" })).toBeVisible();

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Quick add" }).click();
  await page.getByRole("menuitem", { name: "Log engagement" }).click();
  await expect(page).toHaveURL(/\/engagement\?open=new/);
  await expect(page.getByRole("dialog", { name: "Log engagement" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("the palette's New opportunity opens the form", async ({ page }) => {
  const me = await makeUser("REP");
  await signInAs(page, me.email);
  await page.goto("/dashboard");
  const dialog = page.getByRole("dialog", { name: "Search and commands" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await dialog.getByRole("combobox").fill("New opp");
  await dialog.getByRole("option", { name: /New opportunity/ }).click();
  await expect(page).toHaveURL(/\/pipeline\?open=new/);
  await expect(page.getByRole("dialog", { name: "New opportunity" })).toBeVisible();
});

test("roles that cannot create get no create actions", async ({ page }) => {
  const me = await makeUser("LEGAL");
  await signInAs(page, me.email);
  await page.goto("/dashboard");
  await expect(page.getByRole("button", { name: /^Notifications/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quick add" })).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Search and commands" });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(dialog.getByRole("option", { name: /Go to Dashboard/ })).toBeVisible();
  await expect(
    dialog.getByRole("option", { name: /New lead|New opportunity|Log engagement/ }),
  ).toHaveCount(0);
});
