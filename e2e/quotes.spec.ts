import { createHash, randomBytes } from "node:crypto";

import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E15-04: a rep builds a quote on a deal, sends it, and the buyer accepts or declines it on the
// public page; an expired or unknown link shows "not available". Runs at desktop and 390px.
const TAG = `E2EQT${Date.now().toString(36)}`.toUpperCase();

const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

async function seedDeal(info: TestInfo, name: string) {
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const code = `${TAG}${suffix(info)}${name[0]}`.slice(0, 20);
  await db.product.create({
    data: { code, name: `Fibre ${code}`, category: "Connectivity", listPrice: 1_200_000 },
  });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} ${name} Co`, sector: "RETAIL", ownerId: owner.id },
  });
  await db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Ruth",
      lastName: `Phiri ${suffix(info)}`,
      email: `ruth.${suffix(info).toLowerCase()}@kafue.example`,
    },
  });
  const deal = await db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} ${suffix(info)} ${name} deal`,
      amount: 100,
      stage: "PROPOSE",
      closeDate: new Date("2030-06-30"),
      ownerId: owner.id,
      productCodes: [],
    },
  });
  return { code, account, deal };
}

/** A sent quote made straight in the database, with the token its link carries. */
async function sentQuote(info: TestInfo, name: string, validUntil: Date) {
  const { code, deal } = await seedDeal(info, name);
  const token = randomBytes(24).toString("base64url");
  await db.quote.create({
    data: {
      number: 800_000 + Math.floor(Math.random() * 100_000),
      opportunityId: deal.id,
      status: "SENT",
      validUntil,
      sentAt: new Date(),
      listTotal: 1_200_000,
      total: 1_200_000,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      lines: {
        create: {
          productCode: code,
          description: `Fibre ${code}`,
          unitPrice: 1_200_000,
          listTotal: 1_200_000,
          total: 1_200_000,
        },
      },
    },
  });
  return { token, deal };
}

test.afterAll(async () => {
  const deals = await db.opportunity.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = deals.map((d) => d.id);
  const quotes = await db.quote.findMany({
    where: { opportunityId: { in: ids } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({ where: { entityId: { in: quotes.map((q) => q.id) } } });
  await db.quote.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.engagementEvent.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.contract.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

test("a rep builds and sends a quote, the buyer accepts, and the contract starts from it", async ({
  page,
}, info) => {
  test.slow();
  const { code, deal } = await seedDeal(info, "Accept");
  await signIn(page);
  await page.goto(`/pipeline?open=${deal.id}`);
  const quotes = page.getByRole("region", { name: "Quotes" });
  await expect(quotes.getByText("No quotes yet.", { exact: false })).toBeVisible({
    timeout: 20_000,
  });

  // Build: two units for two years, priced live as it is typed.
  await quotes.getByRole("button", { name: "New quote" }).click();
  const builder = quotes.getByRole("form", { name: "New quote" });
  await builder
    .getByLabel("Product (line 1)")
    .selectOption({ label: `Fibre ${code} · K12,000 a year` });
  await builder.getByLabel("Quantity").fill("2");
  await builder.getByLabel("Months").fill("24");
  await expect(builder.locator("[data-quote-builder-total]")).toHaveText("K48,000");
  await builder.getByLabel("Quantity").fill("");
  await expect(builder.locator("[data-quote-builder-total]")).toHaveText("-");
  await builder.getByLabel("Quantity").fill("2");
  await builder.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft quote saved")).toBeVisible();
  const row = quotes.locator("[data-quote]").first();
  await expect(row.locator("[data-quote-status]")).toHaveAttribute("data-quote-status", "DRAFT");
  await expectNoHorizontalScroll(page);

  // Send by email through the composer; it lands on the deal's timeline.
  await row.getByRole("button", { name: "Send quote" }).click();
  const composer = quotes.getByRole("form", { name: /Send quote/ });
  await expect(composer.getByLabel("Message")).toHaveValue(/Hello Ruth,.*\{link\}/);
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(/Quote sent by email to Ruth Phiri/)).toBeVisible();
  await expect(row.locator("[data-quote-status]")).toHaveAttribute("data-quote-status", "SENT");
  const link = (await row.locator("[data-quote-link]").textContent())?.trim() ?? "";
  expect(link).toMatch(/\/quote\/[\w-]{20,}$/);
  await expect(page.getByText(/sent by email to Ruth Phiri/).last()).toBeVisible();

  // The buyer reads it and accepts.
  await page.goto(new URL(link).pathname);
  await expect(page.getByRole("heading", { name: /^Quote Q-/ })).toBeVisible();
  await expect(page.locator("[data-quote-total]")).toHaveText("K48,000");
  await expectNoHorizontalScroll(page);
  await page.getByRole("button", { name: "Accept quote" }).click();
  await page.getByRole("button", { name: "Accept quote" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await page.getByLabel("Your full name").fill("Ruth Phiri");
  await page.getByRole("button", { name: "Accept quote" }).click();
  await expect(page.getByText("Thank you, the quote is accepted")).toBeVisible();
  const saved = await db.opportunity.findUniqueOrThrow({ where: { id: deal.id } });
  expect(saved.amount).toBe(2_400_000);
  expect(saved.productCodes).toEqual([code]);

  // Back on the deal: accepted, and the contract starts with the quote's lines.
  await page.goto(`/pipeline?open=${deal.id}`);
  const accepted = page.getByRole("region", { name: "Quotes" }).locator("[data-quote]").first();
  await expect(accepted.locator("[data-quote-status]")).toHaveAttribute(
    "data-quote-status",
    "ACCEPTED",
    {
      timeout: 20_000,
    },
  );
  await accepted.getByRole("button", { name: /Quote Q-/ }).click();
  await accepted.getByRole("link", { name: "Generate contract" }).click();
  const modal = page.getByRole("dialog", { name: "New contract" });
  await expect(modal.getByText(`From the deal ${deal.name}`)).toBeVisible();
  await expect(modal.getByLabel("Services")).toHaveValue(`2 x Fibre ${code} (24 months)`);
  await expect(modal.getByLabel("Annual value (ZMW)")).toHaveValue("24000");
});

test("the buyer declines with a reason", async ({ page }, info) => {
  const { token, deal } = await sentQuote(info, "Decline", new Date("2030-01-01T00:00:00Z"));
  await page.goto(`/quote/${token}`);
  await page.getByRole("button", { name: "Decline" }).click();
  await page.getByLabel("Your full name").fill("Mwila Banda");
  await page.getByRole("button", { name: "Decline quote" }).click();
  await expect(page.getByText("Tell us why, so we can do better.")).toBeVisible();
  await page.getByLabel("Why not?").fill("Over budget this year");
  await page.getByRole("button", { name: "Decline quote" }).click();
  await expect(page.getByText("Thank you for letting us know")).toBeVisible();
  await expectNoHorizontalScroll(page);
  const quote = await db.quote.findFirstOrThrow({ where: { opportunityId: deal.id } });
  expect(quote).toMatchObject({ status: "DECLINED", declineReason: "Over budget this year" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "You declined this quote" })).toBeVisible();
});

test("an expired or unknown link shows a plain not-available page", async ({ page }, info) => {
  const { token, deal } = await sentQuote(info, "Expired", new Date("2026-01-01T00:00:00Z"));
  await page.goto(`/quote/${token}`);
  await expect(page.getByRole("heading", { name: "This quote isn't available" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept quote" })).toHaveCount(0);
  await expect
    .poll(
      async () => (await db.quote.findFirstOrThrow({ where: { opportunityId: deal.id } })).status,
    )
    .toBe("EXPIRED");
  await page.goto("/quote/this-is-not-a-real-quote-token-12345");
  await expect(page.getByRole("heading", { name: "This quote isn't available" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
