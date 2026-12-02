import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E9-04 to E9-07: Settings, Integrations (log + test buttons), ERP push on won (TC-73), call and
// SMS from a contact, and [Sync to eSPF]. The calls that need an answer from the
// mock-integrations service (call, SMS, eSPF) run only when it is up (INTEGRATIONS_URL).
const db = new PrismaClient();
const TAG = `e2e-in-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const mockUrl = process.env.INTEGRATIONS_URL ?? "http://localhost:4100";

async function mockUp(): Promise<boolean> {
  try {
    return (await fetch(`${mockUrl}/health`, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
}

async function setup(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  const contact = await db.contact.create({
    data: { accountId: account.id, firstName: "Mutale", lastName: "Phiri", phone: "+260971234567" },
  });
  await db.contact.create({
    data: { accountId: account.id, firstName: "Chanda", lastName: "Nophone" },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 100_000_00,
      stage: "NEGOTIATE",
      closeDate: new Date("2027-01-31"),
    },
  });
  return { account, contact, opp };
}

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  const opps = (
    await db.opportunity.findMany({ where: { accountId: { in: accounts } }, select: { id: true } })
  ).map((o) => o.id);
  await db.integrationLog.deleteMany({ where: { payload: { string_contains: TAG } } });
  await db.auditLog.deleteMany({ where: { entityId: { in: [...opps, ...accounts] } } });
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accounts } } });
  await db.opportunity.deleteMany({ where: { id: { in: opps } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

const logRows = (page: Page) =>
  page.getByRole("list", { name: "Integration log" }).getByTestId("integration-log-row");

test("admin tests each adapter and the log refreshes on its own", async ({ page }) => {
  test.slow();
  await signIn(page);
  await page.goto("/settings");
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name: "Integrations" })
    .click();
  await expect(page.getByRole("heading", { name: "Integration log" })).toBeVisible();

  for (const label of ["SMS", "Telephony", "ERP", "eSPF", "Email"]) {
    const before = await db.integrationLog.count();
    await page.getByRole("button", { name: `Test ${label}`, exact: true }).click();
    await expect.poll(() => db.integrationLog.count(), { timeout: 15_000 }).toBeGreaterThan(before);
  }
  await expect(logRows(page).first()).toBeVisible();

  // Polling: a row written elsewhere shows without a reload, marked as failed.
  const row = await db.integrationLog.create({
    data: {
      adapter: "ERP",
      direction: "OUT",
      status: "FAILED",
      payload: { op: "pushOrder", error: { code: "HTTP", message: `${TAG} polled row` } },
    },
  });
  const polled = logRows(page).filter({ hasText: `${TAG} polled row` });
  await expect(polled).toBeVisible({ timeout: 15_000 });
  await expect(polled.getByText("Failed", { exact: true })).toBeVisible();
  await db.integrationLog.delete({ where: { id: row.id } });
  await expectNoHorizontalScroll(page);
});

test("winning a deal pushes its order to the ERP once (TC-73)", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.retry}`;
  const { opp } = await setup(prefix);
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${opp.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Racks` });
  await drawer.getByRole("button", { name: "Mark as won" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Mark as won" }).click();
  await expect
    .poll(async () => (await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } })).stage, {
      timeout: 15_000,
    })
    .toBe("CLOSED_WON");

  const erpRows = () =>
    db.integrationLog.findMany({
      where: {
        adapter: "ERP",
        payload: { path: ["request", "order", "externalRef"], equals: opp.id },
      },
    });
  await expect.poll(async () => (await erpRows()).length, { timeout: 15_000 }).toBe(1);
  const won = await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } });

  await page.goto("/settings?tab=integrations");
  const row = won.erpOrderId
    ? logRows(page).filter({ hasText: won.erpOrderId })
    : logRows(page).filter({ hasText: "Failed" }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  if (won.erpOrderId) await expect(row).toContainText(`Order for ${prefix} Kafue Foods`);
});

test("call and SMS a contact, then sync the account to eSPF", async ({ page }, info) => {
  test.slow();
  test.skip(!(await mockUp()), "mock-integrations is not running");
  const prefix = `${TAG}-${info.project.name}${info.retry}c`;
  const { account } = await setup(prefix);
  await signIn(page);
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${account.id}&section=contacts`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Kafue Foods` });

  await expect(drawer.getByRole("button", { name: "Call Chanda Nophone" })).toBeDisabled();
  await expect(drawer.getByRole("button", { name: "SMS Chanda Nophone" })).toBeDisabled();

  await drawer.getByRole("button", { name: "Call Mutale Phiri" }).click();
  await expect(page.getByText(/Call with Mutale Phiri logged/)).toBeVisible({ timeout: 15_000 });

  await drawer.getByRole("button", { name: "SMS Mutale Phiri" }).click();
  await drawer.getByRole("button", { name: "Send SMS" }).click();
  await expect(drawer.getByText("Write a message.")).toBeVisible();
  await drawer.getByLabel("Message to Mutale Phiri").fill("See you at the DC tour on Friday");
  await drawer.getByRole("button", { name: "Send SMS" }).click();
  await expect(page.getByText("SMS to Mutale Phiri queued")).toBeVisible({ timeout: 15_000 });

  await drawer.getByRole("tab", { name: "Timeline" }).click();
  await expect(drawer.getByText("Call with Mutale Phiri")).toBeVisible({ timeout: 15_000 });
  await expect(drawer.getByText(/Duration \d/)).toBeVisible();
  await expect(drawer.getByText("SMS to Mutale Phiri")).toBeVisible();
  // The mock's delivery receipt (2 s) moves the SMS from Queued to Sent.
  await expect(async () => {
    await page.reload();
    await expect(drawer.getByTestId("delivery-status")).toHaveText("Sent", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await drawer.getByRole("tab", { name: "Overview" }).click();
  await drawer.getByRole("button", { name: "Sync to eSPF" }).click();
  await expect(drawer.getByText(/ESPF-\w+ · (Active|Suspended)/)).toBeVisible({
    timeout: 15_000,
  });
  await expectNoHorizontalScroll(page);
});
