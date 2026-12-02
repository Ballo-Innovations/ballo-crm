import bcrypt from "bcryptjs";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db, withRole } from "./db";

// E14-04: a manager writes a template; a rep inserts it into an SMS, filled in from the
// record; a field with no value holds the send; a new workspace sees the empty state.
const TAG = `e2e-tp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "Templates!2026";
const orgIds: string[] = [];

test.afterAll(async () => {
  const templates = await db.messageTemplate.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({ where: { entityId: { in: templates.map((t) => t.id) } } });
  await db.messageTemplate.deleteMany({ where: { name: { startsWith: TAG } } });
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accounts } } });
  await db.contact.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.user.deleteMany({ where: { email: { startsWith: TAG } } });
  for (const id of orgIds) {
    await db.auditLog.deleteMany({ where: { organisationId: id } });
    await db.messageTemplate.deleteMany({ where: { organisationId: id } });
    await db.membership.deleteMany({ where: { organisationId: id } });
    await db.organisation.delete({ where: { id } }).catch(() => undefined);
  }
  await db.$disconnect();
});

async function newUser(prefix: string, organisationId: string, role: "MANAGER" | "REP") {
  const email = `${prefix}-${role.toLowerCase()}@test.local`.toLowerCase();
  await db.user.create({
    data: {
      email,
      name: `Chanda ${role === "MANAGER" ? "Manager" : "Rep"}`,
      password: await bcrypt.hash(PASSWORD, 10),
      lastOrganisationId: organisationId,
      memberships: { create: { organisationId, role } },
    },
  });
  return email;
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 30_000 });
}

test("a new workspace sees the empty state and adds the starter templates", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const org = await db.organisation.create({
    data: {
      name: `${prefix} Co`,
      slug: prefix.toLowerCase(),
      status: "ACTIVE",
      plan: "STARTER",
      onboardedAt: new Date(),
    },
  });
  orgIds.push(org.id);
  await signInAs(page, await newUser(prefix, org.id, "MANAGER"));

  await page.goto("/templates");
  await expect(page.getByRole("heading", { level: 1, name: "Message templates" })).toBeVisible();
  await expect(page.getByText("No templates yet")).toBeVisible({ timeout: 20_000 });
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Add starter templates" }).click();
  await expect(page.getByText("9 starter templates added")).toBeVisible();
  await expect(
    page.locator("[data-template-name]:visible", { hasText: "SMS: first hello" }),
  ).toBeVisible();
  await expect(page.getByText("9 templates", { exact: false })).toBeVisible();
});

test("a manager writes a template; a rep's page has none to manage", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  await signIn(page);
  await page.goto("/settings?tab=templates");
  await expect(page.getByRole("link", { name: "Templates" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "New template" }).click();
  const form = page.getByRole("form", { name: "New template" });
  await expect(form).toBeVisible();

  // Empty: both fields say what is missing and nothing is saved.
  await form.getByRole("button", { name: "Add template" }).click();
  await expect(form.getByText("Give the template a name.")).toBeVisible();
  await expect(form.getByText("Write the message.")).toBeVisible();

  // An unknown placeholder is refused.
  await form.getByLabel("Name").fill(`${prefix} Pricing`);
  await form.getByLabel("Message").fill("Hi {{nickname}}");
  await form.getByRole("button", { name: "Add template" }).click();
  await expect(form.getByText(/\{\{nickname\}\} is not a field/)).toBeVisible();

  await form.getByLabel("Message").fill("Hi ");
  await form.getByRole("button", { name: "Contact first name" }).click();
  await form.getByLabel("Message").press("End");
  await form.getByLabel("Message").pressSequentially(", about ");
  await form.getByRole("button", { name: "Product", exact: true }).click();
  await expect(form.getByLabel("Message")).toHaveValue(
    "Hi {{contact_first_name}}, about {{product}}",
  );
  await expect(form.getByText(/characters, 1 SMS part/)).toBeVisible();
  await form.getByRole("button", { name: "Add template" }).click();
  await expect(page.getByText("Template added")).toBeVisible();
  const saved = await db.messageTemplate.findFirstOrThrow({ where: { name: `${prefix} Pricing` } });
  expect(saved).toMatchObject({
    channel: "SMS",
    body: "Hi {{contact_first_name}}, about {{product}}",
  });
  await expectNoHorizontalScroll(page);
});

test("a rep cannot open the template manager", async ({ page }, info) => {
  const prefix = `${TAG}-rep-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  await signInAs(page, await newUser(prefix, DEMO_ORG_ID, "REP"));
  const res = await page.goto("/templates");
  expect(res?.status()).toBe(403);
  await expect(page.getByRole("button", { name: "New template" })).toHaveCount(0);
});

test("a rep inserts a template into an SMS; a missing field is named and holds the send", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.contact.create({
    data: { accountId: account.id, firstName: "Ruth", lastName: "Phiri", phone: "+260971234567" },
  });
  await db.messageTemplate.create({
    data: {
      organisationId: DEMO_ORG_ID,
      name: `${prefix} Hello`,
      channel: "SMS",
      body: "Hi {{contact_first_name}} at {{company}}, the {{product}} quote is ready.",
    },
  });

  await signIn(page);
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${account.id}&section=contacts`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Kafue Foods` });
  await expect(async () => {
    await drawer.getByRole("button", { name: "SMS Ruth Phiri" }).click();
    await expect(drawer.getByRole("button", { name: "Insert template" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await drawer.getByRole("button", { name: "Insert template" }).click();
  const list = drawer.getByRole("group", { name: "Templates" });
  await list.getByRole("button", { name: new RegExp(`${prefix} Hello`) }).click();

  const box = drawer.getByLabel("Message to Ruth Phiri");
  await expect(box).toHaveValue(
    `Hi Ruth at ${prefix} Kafue Foods, the {{product}} quote is ready.`,
  );
  await expect(drawer.getByText(/This record has no Product/)).toBeVisible();

  // Sending as it is is held and nothing goes out.
  await drawer.getByRole("button", { name: "Send SMS" }).click();
  await expect(drawer.getByText("Fill in Product before sending.")).toBeVisible();
  expect(await db.engagementEvent.count({ where: { accountId: account.id, type: "SMS" } })).toBe(0);

  // The rep edits the text, then it sends.
  await box.fill(`Hi Ruth at ${prefix} Kafue Foods, the fibre quote is ready.`);
  await drawer.getByRole("button", { name: "Send SMS" }).click();
  await expect(page.getByText("SMS to Ruth Phiri queued")).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => db.engagementEvent.count({ where: { accountId: account.id, type: "SMS" } }))
    .toBe(1);
  await expectNoHorizontalScroll(page);
});
