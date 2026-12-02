import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { signIn, signInWait } from "./helpers";

// E8-02: Settings, Audit log. A Kanban move (TC-11) shows with its stage diff (TC-70).
const db = new PrismaClient();
const TAG = `e2e-au-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  const opps = (
    await db.opportunity.findMany({ where: { accountId: { in: accounts } }, select: { id: true } })
  ).map((o) => o.id);
  await db.auditLog.deleteMany({ where: { entityId: { in: [...opps, ...accounts] } } });
  await db.opportunity.deleteMany({ where: { id: { in: opps } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

test("a stage move shows in the audit log with its before and after", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue`, sector: "RETAIL", ownerId: admin.id },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31"),
    },
  });

  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${opp.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Racks` });
  await expect(async () => {
    await drawer.getByRole("radio", { name: "Propose" }).click();
    await expect(page.getByText("Moved to Propose", { exact: true })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  await expect
    .poll(async () => (await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } })).stage)
    .toBe("PROPOSE");

  await page.goto(`/settings?tab=audit&q=${opp.id}`);
  const log = page.getByRole("list", { name: "Audit log" });
  const item = log.getByRole("listitem").filter({ hasText: opp.id });
  await expect(item).toHaveCount(1);
  await item.getByRole("button").click();
  const stageRow = item.getByRole("row").filter({ hasText: "stage" }).first();
  await expect(stageRow).toContainText("QUALIFY");
  await expect(stageRow).toContainText("PROPOSE");

  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("checkbox", { name: "Opportunity", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/entity=Opportunity/);
  await expect(item).toHaveCount(1);

  await page.goto(`/settings?tab=audit&q=${TAG}-no-such-record`);
  await expect(page.getByRole("heading", { name: "No changes match" })).toBeVisible();
});

test("the audit API is for admins only", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Work email").fill("bwalya@compass.zm");
  await page.getByLabel("Password").fill("Compass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
  const api = await page.request.get("/api/v1/admin/audit");
  expect(api.status()).toBe(403);
});
