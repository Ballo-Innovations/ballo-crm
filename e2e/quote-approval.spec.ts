import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, signInWait } from "./helpers";
import { db } from "./db";

// E15-05: a rep over their discount limit asks for approval with a reason; a manager approves
// one request and rejects another with a comment. Runs at desktop and 390px.
const TAG = `E2EQA${Date.now().toString(36)}`.toUpperCase();
const password = process.env.E2E_PASSWORD ?? "Compass!2026";
const REP = "mutale@compass.zm";
const MANAGER = "chanda@compass.zm";

async function signInAs(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

const tag = (info: TestInfo) => `${TAG}${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

/** A deal of the rep's with one draft quote giving 15% off by hand (a rep may give 10%). */
async function seed(info: TestInfo, status: "DRAFT" | "PENDING_APPROVAL") {
  const rep = await db.user.findUniqueOrThrow({ where: { email: REP } });
  const code = `${tag(info)}${status[0]}`.slice(0, 20);
  await db.product.create({
    data: { code, name: `Rack ${code}`, category: "Hosting", listPrice: 2_400_000 },
  });
  const account = await db.account.create({
    data: { name: `${tag(info)} ${status} Co`, sector: "RETAIL", ownerId: rep.id },
  });
  const deal = await db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${tag(info)} ${status} deal`,
      amount: 100,
      stage: "NEGOTIATE",
      closeDate: new Date("2030-06-30"),
      ownerId: rep.id,
      productCodes: [],
    },
  });
  const number = 700_000 + Math.floor(Math.random() * 100_000);
  const quote = await db.quote.create({
    data: {
      number,
      opportunityId: deal.id,
      status,
      validUntil: new Date("2030-01-01T00:00:00Z"),
      createdById: rep.id,
      listTotal: 2_400_000,
      discountTotal: 360_000,
      total: 2_040_000,
      lines: {
        create: {
          productCode: code,
          description: `Rack ${code}`,
          unitPrice: 2_400_000,
          listTotal: 2_400_000,
          manualDiscount: 360_000,
          total: 2_040_000,
        },
      },
      approvals:
        status === "PENDING_APPROVAL"
          ? { create: { requestedById: rep.id, reason: "Matching a rival", discountBps: 1_500 } }
          : undefined,
    },
  });
  return { deal, quote, label: `Q-${number}` };
}

test.afterAll(async () => {
  const deals = await db.opportunity.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = deals.map((d) => d.id);
  const quotes = await db.quote.findMany({
    where: { opportunityId: { in: ids } },
    select: { id: true, approvals: { select: { id: true } } },
  });
  const entityIds = quotes.flatMap((q) => [q.id, ...q.approvals.map((a) => a.id)]);
  await db.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await db.notification.deleteMany({
    where: { href: { in: ids.map((id) => `/pipeline?open=${id}`) } },
  });
  await db.quote.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

test("a rep asks for approval and a manager approves", async ({ page }, info) => {
  test.slow();
  const { deal, quote, label } = await seed(info, "DRAFT");
  await signInAs(page, REP);
  await page.goto(`/pipeline?open=${deal.id}`);
  const row = page.locator(`[data-quote="${label}"]`);
  const approval = row.locator("[data-approval]");
  await expect(approval.getByText("Discount 15%")).toBeVisible({ timeout: 20_000 });
  await expect(approval.getByText("your limit 10%", { exact: false })).toBeVisible();
  await expect(row.getByRole("button", { name: "Send quote" })).toHaveCount(0);

  await approval.getByRole("button", { name: "Ask for approval" }).click();
  const ask = approval.getByRole("form", { name: "Ask for approval" });
  await ask.getByRole("button", { name: "Send for approval" }).click();
  await expect(ask.getByText("Say why this discount is needed.")).toBeVisible();
  await ask.getByLabel("Why is this discount needed?").fill("Matching a rival's offer");
  await ask.getByRole("button", { name: "Send for approval" }).click();
  await expect(page.getByText("Sent for approval")).toBeVisible();
  await expect(row.locator("[data-quote-status]")).toHaveAttribute(
    "data-quote-status",
    "PENDING_APPROVAL",
  );
  await expectNoHorizontalScroll(page);

  await signInAs(page, MANAGER);
  await page.goto(`/pipeline?open=${deal.id}`);
  const mine = page.locator(`[data-quote="${label}"] [data-approval]`);
  await expect(mine.getByText("Matching a rival's offer")).toBeVisible({ timeout: 20_000 });
  await mine.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Discount approved; the rep has been told")).toBeVisible();
  await expect(mine.getByText(/15% approved by/)).toBeVisible();
  await expect
    .poll(async () => (await db.quote.findUniqueOrThrow({ where: { id: quote.id } })).status)
    .toBe("APPROVED");
});

test("a manager rejects with a comment and the quote goes back to draft", async ({
  page,
}, info) => {
  test.slow();
  const { deal, quote, label } = await seed(info, "PENDING_APPROVAL");
  await signInAs(page, MANAGER);
  await page.goto(`/pipeline?open=${deal.id}`);
  const box = page.locator(`[data-quote="${label}"] [data-approval]`);
  await box.getByRole("button", { name: "Reject" }).click({ timeout: 20_000 });
  const form = box.getByRole("form", { name: "Reject the discount" });
  await form.getByRole("button", { name: "Reject" }).click();
  await expect(form.getByText("Tell the rep why, so they can change the quote.")).toBeVisible();
  await form.getByLabel("Why not?").fill("Try 10%");
  await form.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("Discount rejected; the rep has been told")).toBeVisible();
  await expect(box.getByText(/Rejected by/)).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expect
    .poll(async () => (await db.quote.findUniqueOrThrow({ where: { id: quote.id } })).status)
    .toBe("DRAFT");
});
