import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E7-01..E7-07: new contract from a template, PDF, send, public signing, renewals, and the
// contract from a won deal. Each run creates its own records (marked with TAG) and removes them.
const db = new PrismaClient();
const TAG = `e2e-ct-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const S3 = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const DAY = 86_400_000;

async function storageUp() {
  try {
    return (await fetch(`${S3}/minio/health/live`, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

test.afterAll(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  await db.contract.deleteMany({
    where: {
      OR: [
        { title: { startsWith: TAG } },
        { accountId: { in: ids } },
        { mergeData: { path: ["accountName"], string_starts_with: TAG } },
      ],
    },
  });
  await db.opportunity.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

/** Walks the new-contract flow for the first account and saves a draft. */
async function createDraft(page: Page, customer: string) {
  await page.getByRole("button", { name: "New from template" }).first().click();
  const modal = page.getByRole("dialog", { name: "New contract" });
  await modal.getByRole("radio", { name: "Master Services Agreement" }).click();
  await modal.getByRole("button", { name: "Next: details" }).click();
  await expect(modal.getByText("Pick an account.")).toBeVisible();
  await modal.locator("select[name=accountId]").selectOption({ index: 1 });
  await modal.getByRole("button", { name: "Next: details" }).click();

  // Prefilled from the account; an empty required field blocks the preview.
  await expect(modal.getByLabel("Customer name")).not.toHaveValue("");
  await modal.getByLabel("Services").fill("");
  await modal.getByRole("button", { name: "Preview" }).click();
  await expect(modal.getByText("Enter the services.")).toBeVisible();
  await modal.getByLabel("Services").fill("Colocation, SD-WAN");
  await modal.getByLabel("Annual value (ZMW)").fill("250,000");
  await modal.getByLabel("Customer signatory").fill("Ruth Phiri");
  await modal.getByLabel("Signatory title").fill("Chief Financial Officer");
  await modal.getByLabel("Customer name").fill(customer);
  await modal.getByRole("button", { name: "Preview" }).click();

  // TC-60: the preview shows the merged text with nothing left in {{ }}.
  const preview = modal.locator("[data-contract-text]");
  await expect(preview).toContainText("Colocation, SD-WAN");
  await expect(preview).toContainText("K250,000");
  await expect(preview).not.toContainText("{{");
  await modal.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft contract saved")).toBeVisible();
}

test("creates a contract from a template, generates, sends and gets it signed (TC-60..63)", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const customer = `${TAG} ${info.project.name} Kafue Mills`;
  await signIn(page);
  // On a phone the nav sits behind the menu button.
  const menu = page.getByRole("button", { name: "Open menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Contracts" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Contracts" })).toBeVisible();

  await createDraft(page, customer);
  const detail = page.getByRole("dialog").filter({ has: page.locator("[data-status-title]") });
  await expect(detail.locator("[data-status-title]")).toHaveText("Generate the PDF");
  await expect(
    detail.getByRole("list", { name: "Contract progress" }).locator("[aria-current=step]"),
  ).toContainText("Draft");
  await expectNoHorizontalScroll(page);

  if (!(await storageUp())) {
    // Without MinIO the PDF cannot be stored: the user sees why and the contract stays a draft.
    await detail.getByRole("button", { name: "Generate PDF" }).click();
    await expect(detail.getByRole("alert")).toContainText("Document storage isn't available");
    await expect(detail.locator("[data-status-title]")).toHaveText("Generate the PDF");
    return;
  }

  await detail.getByRole("button", { name: "Generate PDF" }).click();
  await expect(detail.locator("[data-status-title]")).toHaveText("The PDF is ready");

  // TC-61: the download returns the PDF.
  const href = await detail.getByRole("link", { name: "Download PDF" }).getAttribute("href");
  const pdf = await page.request.get(href!);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  await detail.getByRole("button", { name: "Send for signature" }).click();
  const form = detail.getByRole("form", { name: "Send for signature" });
  await form.getByRole("button", { name: "Send", exact: true }).click();
  await expect(form.getByText("Enter the signer's name.")).toBeVisible();
  await form.getByLabel("Signer 1 name").fill("Ruth Phiri");
  await form.getByLabel("Signer 1 email").fill("ruth@kafuemills.example");
  await form.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Sent for signature")).toBeVisible();
  await expect(detail.locator("[data-status-title]")).toHaveText("Waiting for 1 signature");
  const link = await detail.locator("[data-sign-link]").getAttribute("data-sign-link");
  expect(link).toMatch(/\/sign\/[\w-]{30,}$/);

  // TC-62: the link opens in a fresh browser without signing in; draw, agree, sign.
  const signer = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const sp = await signer.newPage();
  await sp.goto(new URL(link!).pathname);
  await expect(
    sp.getByRole("heading", { level: 1, name: /Master Services Agreement/ }),
  ).toBeVisible();
  const sign = sp.getByRole("button", { name: "Sign contract" });
  await expect(sign).toBeDisabled();
  await expect(sp.getByText("Add a signature to continue")).toBeVisible();
  const box = (await sp.locator("[data-signature-pad]").boundingBox())!;
  await sp.mouse.move(box.x + 30, box.y + 100);
  await sp.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await sp.mouse.move(box.x + 30 + i * 15, box.y + 100 - (i % 3) * 18, { steps: 2 });
  }
  await sp.mouse.up();
  await sp.getByText("I agree to sign this contract electronically").click();
  await expect(sign).toBeEnabled();
  await expectNoHorizontalScroll(sp);
  await sign.click();
  await expect(sp.getByText("The contract is signed.")).toBeVisible();

  // TC-63: the link works once.
  await sp.reload();
  await expect(
    sp.getByRole("heading", { name: "You've already signed this contract" }),
  ).toBeVisible();
  await signer.close();

  await page.reload();
  await expect(detail.locator("[data-status-title]")).toHaveText("Signed by everyone");
  const signedHref = await detail.getByRole("link", { name: "Signed PDF" }).getAttribute("href");
  const signedPdf = await page.request.get(signedHref!);
  expect((await signedPdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("an unknown signing link says so, without signing in", async ({ page }) => {
  await page.goto("/sign/this-is-not-a-real-signing-token-123");
  await expect(page.getByRole("heading", { name: "This signing link isn't valid" })).toBeVisible();
  await expect(page).toHaveURL(/\/sign\//);
  await expectNoHorizontalScroll(page);
});

test("renewals lists contracts ending within 90 days, soonest first, with their mark (TC-64)", async ({
  page,
}, info) => {
  const owner = await db.user.findFirstOrThrow({ where: { email: "admin@compass.zm" } });
  const template = await db.contractTemplate.findFirstOrThrow({
    where: { name: "Master Services Agreement" },
  });
  const account = await db.account.create({
    data: { name: `${TAG} ${info.project.name} Renewal Co`, sector: "RETAIL", ownerId: owner.id },
  });
  const now = Date.now();
  for (const days of [75, 20]) {
    await db.contract.create({
      data: {
        accountId: account.id,
        templateId: template.id,
        title: `${TAG} ends in ${days}`,
        status: "ACTIVE",
        annualValue: 10_000_000,
        startDate: new Date(now - 300 * DAY),
        endDate: new Date(now + days * DAY),
        mergeData: {},
      },
    });
  }
  await signIn(page);
  await page.goto("/contracts");
  await page.getByRole("link", { name: "Renewals" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Renewals" })).toBeVisible();
  const rows = page.locator(":is(tr, li):visible", {
    has: page.locator("[data-renewal-account]", { hasText: account.name }),
  });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("30 days");
  await expect(rows.nth(1)).toContainText("90 days");
  await expectNoHorizontalScroll(page);
  await rows.nth(0).locator("[data-renewal-account]").click();
  await expect(page.getByRole("dialog", { name: `${TAG} ends in 20` })).toBeVisible();
});

test("a won deal opens the new-contract flow prefilled; the contract keeps the deal (E7-07)", async ({
  page,
}, info) => {
  const owner = await db.user.findFirstOrThrow({ where: { email: "admin@compass.zm" } });
  const account = await db.account.create({
    data: {
      name: `${TAG} ${info.project.name} Won Co`,
      sector: "MINING",
      city: "Kitwe",
      ownerId: owner.id,
    },
  });
  const won = await db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} Won deal`,
      amount: 45_000_000,
      stage: "CLOSED_WON",
      closeDate: new Date(),
      wonAt: new Date(),
      ownerId: owner.id,
      productCodes: [],
    },
  });
  await signIn(page);
  await page.goto(`/pipeline?open=${won.id}`);
  await page.getByRole("link", { name: "Generate contract" }).click();
  const modal = page.getByRole("dialog", { name: "New contract" });
  await expect(modal.getByText(`From the won deal ${won.name}`)).toBeVisible();
  await expect(modal.getByLabel("Annual value (ZMW)")).toHaveValue("450000");
  await expect(modal.getByLabel("Customer name")).toHaveValue(account.name);
  await modal.getByLabel("Services").fill("Colocation");
  await modal.getByLabel("Customer signatory").fill("Mwila Banda");
  await modal.getByLabel("Signatory title").fill("Director");
  await modal.getByRole("button", { name: "Preview" }).click();
  await modal.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft contract saved")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await db.contract.findFirst({ where: { accountId: account.id } }))?.opportunityId,
    )
    .toBe(won.id);
});

// Renewals has its own loading state, not the Contracts one.
test("renewals shows its own title while it loads", async ({ page }) => {
  await signIn(page);
  await page.goto("/contracts");
  // Hold the renewals page's server response so the loading state stays on screen.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(/\/contracts\/renewals/, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("link", { name: "Renewals" }).click();
  await expect(page.getByText("Loading renewals")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Renewals" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Contracts" })).toHaveCount(0);
  release();
  await expect(page).toHaveURL(/\/contracts\/renewals/);
});
