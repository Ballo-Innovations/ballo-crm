import bcrypt from "bcryptjs";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E14-05: an admin builds a rule, switches it on, a real change runs it, and the run log shows
// what it did. Each run's rule only matches leads owned by a rep made for that run, so it never
// touches what other specs create.
const TAG = `e2e-au-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "Automate!2026";

test.afterAll(async () => {
  const rules = await db.automationRule.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ruleIds = rules.map((r) => r.id);
  await db.automationRun.deleteMany({ where: { ruleId: { in: ruleIds } } });
  await db.auditLog.deleteMany({ where: { entityId: { in: ruleIds } } });
  await db.automationRule.deleteMany({ where: { id: { in: ruleIds } } });
  const leads = (
    await db.lead.findMany({ where: { company: { startsWith: TAG } }, select: { id: true } })
  ).map((l) => l.id);
  await db.task.deleteMany({ where: { leadId: { in: leads } } });
  await db.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: leads } } });
  await db.notification.deleteMany({
    where: { href: { in: leads.map((id) => `/leads?open=${id}`) } },
  });
  await db.lead.deleteMany({ where: { id: { in: leads } } });
  await db.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await db.$disconnect();
});

async function newMember(prefix: string, role: "REP" | "MANAGER", name: string) {
  const email = `${prefix}-${role.toLowerCase()}@test.local`.toLowerCase();
  return db.user.create({
    data: {
      email,
      name,
      password: await bcrypt.hash(PASSWORD, 10),
      lastOrganisationId: DEMO_ORG_ID,
      memberships: { create: { organisationId: DEMO_ORG_ID, role, teamId: prefix } },
    },
  });
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 30_000 });
}

test("an admin builds a rule, switches it on, and reads what it did", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const repName = `Rep ${prefix.slice(-10)}`;
  const rep = await newMember(prefix, "REP", repName);
  const ruleName = `${prefix} New lead call`;

  await signIn(page);
  await page.goto("/settings?tab=automations");
  await expect(page.getByRole("link", { name: "Automations" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "New rule" }).click();
  const form = page.getByRole("form", { name: "New rule" });
  await expect(form).toBeVisible();

  // Empty name and an action with no task: each field says what is missing.
  await form.getByRole("button", { name: "Add rule" }).click();
  await expect(form.getByText("Give the rule a name.")).toBeVisible();
  await expect(form.getByText("Say what the task is.")).toBeVisible();
  expect(await db.automationRule.count({ where: { name: ruleName } })).toBe(0);

  // A days trigger asks for its days.
  await form.getByLabel("When this happens").selectOption("DEAL_IDLE");
  await expect(form.getByLabel("Days without activity")).toBeVisible();
  await form.getByLabel("When this happens").selectOption("LEAD_CREATED");
  await expect(form.getByLabel("Days without activity")).toHaveCount(0);

  await form.getByLabel("Name").fill(ruleName);
  await form.getByRole("button", { name: repName }).click();
  await expect(form.getByRole("button", { name: repName })).toHaveAttribute("aria-pressed", "true");
  await form.getByLabel("Task").fill("Call the new lead today");
  await form.getByLabel("Due in days").fill("0");
  await form.getByRole("button", { name: "Add rule" }).click();
  await expect(page.getByText("Rule added, switched off")).toBeVisible();
  const saved = await db.automationRule.findFirstOrThrow({ where: { name: ruleName } });
  expect(saved).toMatchObject({ trigger: "LEAD_CREATED", enabled: false });
  expect(saved.conditions).toEqual({ ownerIds: [rep.id] });
  await expectNoHorizontalScroll(page);

  // Open it, see the empty run log, switch it on.
  await page.goto(`/automations?open=${saved.id}`);
  const drawer = page.getByRole("dialog", { name: ruleName });
  const log = drawer.getByRole("region", { name: "Run log" });
  await expect(log.getByText(/Nothing yet/)).toBeVisible({ timeout: 20_000 });
  await drawer.getByRole("button", { name: "Switch on" }).click();
  await expect(page.getByText("Rule switched on")).toBeVisible();
  await expect
    .poll(
      async () => (await db.automationRule.findUniqueOrThrow({ where: { id: saved.id } })).enabled,
    )
    .toBe(true);

  // A real change: a lead for the rep, added through the form.
  const company = `${prefix} Lumwana Stores`;
  await page.goto("/leads");
  await page.getByRole("button", { name: "Add lead" }).click();
  const leadDrawer = page.getByRole("dialog", { name: "New lead" });
  await leadDrawer.getByLabel("Company").fill(company);
  await leadDrawer.getByLabel("Contact name").fill("Ruth Phiri");
  await leadDrawer.getByLabel("Owner").selectOption(rep.id);
  await leadDrawer.getByRole("button", { name: "Save lead" }).click();
  await expect(page.getByText("Lead added")).toBeVisible();
  const lead = await db.lead.findFirstOrThrow({ where: { company } });
  await expect
    .poll(() => db.task.count({ where: { leadId: lead.id, title: "Call the new lead today" } }))
    .toBe(1);

  // The run log names the lead and links to it.
  await page.goto(`/automations?open=${saved.id}`);
  await expect(log.getByText("Done")).toBeVisible({ timeout: 20_000 });
  await expect(log.getByRole("link", { name: company })).toHaveAttribute(
    "href",
    `/leads?open=${lead.id}`,
  );
  await expectNoHorizontalScroll(page);
});

test("a rep cannot open automations", async ({ page }, info) => {
  const prefix = `${TAG}-rep-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const rep = await newMember(prefix, "REP", "Rep Only");
  await signInAs(page, rep.email);
  const res = await page.goto("/automations");
  expect(res?.status()).toBe(403);
  await expect(page.getByRole("button", { name: "New rule" })).toHaveCount(0);
});

test("a manager without rules sees the empty state and adds the starters, switched off", async ({
  page,
}, info) => {
  const prefix = `${TAG}-mgr-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const manager = await newMember(prefix, "MANAGER", "Manager Only");
  await signInAs(page, manager.email);
  await page.goto("/automations");
  await expect(page.getByRole("heading", { level: 1, name: "Automations" })).toBeVisible();
  // The demo workspace may already hold rules; the starters are added once either way.
  const empty = page.getByText("No rules yet");
  if (await empty.isVisible()) {
    await page.getByRole("button", { name: "Add starter rules" }).click();
    // Desktop and phone runs share the workspace, so the other may have added them first.
    await expect(
      page.getByText(/3 starter rules added, switched off|The starter rules are already here/),
    ).toBeVisible();
  }
  await expect(
    page.locator("[data-rule-name]:visible", { hasText: "New lead: call within a day" }).first(),
  ).toBeVisible();
  const starters = await db.automationRule.findMany({
    where: { organisationId: DEMO_ORG_ID, name: "New lead: call within a day" },
  });
  expect(starters.every((r) => !r.enabled)).toBe(true);
  await expectNoHorizontalScroll(page);
});
