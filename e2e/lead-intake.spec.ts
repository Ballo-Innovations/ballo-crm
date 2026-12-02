import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// E9-09: a visitor fills in the public website form; the lead appears on /leads as "Website form".
const TAG = `e2e-in-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const leads = await db.lead.findMany({
    where: { company: { startsWith: TAG } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({ where: { entityId: { in: leads.map((l) => l.id) } } });
  await db.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
  await db.$disconnect();
});

test("a website enquiry becomes a lead that a rep can find by channel", async ({ page }, info) => {
  test.slow(); // public form, then sign in and the leads list
  const company = `${TAG} ${info.project.name} Mwanza Hardware`;

  // The demo organisation's own public form (ADR-005); plain /enquiry is BalloCRM's sales form.
  await page.goto("/enquiry?org=luangwa");
  await expect(
    page.getByRole("heading", { level: 1, name: "Tell us what you need" }),
  ).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Enter your company name.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();

  await page.getByLabel("Your name").fill("Grace Mwanza");
  await page.getByLabel("Company").fill(company);
  await page.getByLabel("Work email").fill(`grace@${TAG}-hardware.example`);
  await page.getByLabel("Phone (optional)").fill("0977 555 123");
  await page.getByLabel("What do you need? (optional)").fill("Internet for our four shops");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("status")).toContainText("Thanks, we have your message");

  await signIn(page);
  await page.goto(`/leads?channel=WEB_FORM&q=${encodeURIComponent(company)}`);
  const name = page.locator("[data-lead-company]:visible", { hasText: company });
  await expect(name).toHaveCount(1);
  await expectNoHorizontalScroll(page);

  await name.click();
  const drawer = page.getByRole("dialog", { name: company });
  await expect(drawer.getByText("Came in via")).toBeVisible();
  await expect(drawer.getByText("Website form").first()).toBeVisible();
  await expect(drawer.getByLabel("Notes (optional)")).toHaveValue(/Internet for our four shops/);
});
