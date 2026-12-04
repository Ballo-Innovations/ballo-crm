import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E15-09: an item is added to the library tied to a product, found on a deal with that
// product, and sent as a link that opens without signing in; the sent count goes up.
const TAG = `E2EMT${Date.now().toString(36)}`.toUpperCase();
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

test.afterAll(async () => {
  const deals = await db.opportunity.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = deals.map((d) => d.id);
  await db.trackedLink.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.engagementEvent.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.salesAsset.deleteMany({ where: { title: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

test("material is added, found on a matching deal and sent as a link", async ({ page }, info) => {
  test.slow();
  const code = `${TAG}${suffix(info)}`.slice(0, 20);
  const product = `Edge Fibre ${code}`;
  const title = `${TAG} ${suffix(info)} Retail case study`;
  await db.product.create({
    data: { code, name: product, category: "Connectivity", listPrice: 1_200_000 },
  });
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} Co`, sector: "RETAIL", ownerId: owner.id },
  });
  const deal = await db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} ${suffix(info)} deal`,
      amount: 100,
      stage: "PROPOSE",
      closeDate: new Date("2030-06-30"),
      ownerId: owner.id,
      productCodes: [code],
    },
  });

  // Add it to the library.
  await signIn(page);
  await page.goto("/materials?open=new");
  const form = page.getByRole("form", { name: "New material" });
  await form.getByRole("button", { name: "Add material" }).click();
  await expect(form.getByText("Give it a title buyers will understand.")).toBeVisible();
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Kind").selectOption({ label: "Case study" });
  await form.getByText(product, { exact: true }).click();
  await form.getByLabel("File").setInputFiles({
    name: "case.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 retail case"),
  });
  await form.getByRole("button", { name: "Add material" }).click();
  await expect(page.getByText(`${title} added`)).toBeVisible();
  await expect(page.locator(`[data-material="${title}"]`)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Find it on the deal and make a link.
  await page.goto(`/pipeline?open=${deal.id}`);
  const panel = page.locator("[data-materials-panel]");
  const item = panel.locator(`[data-deal-material="${title}"]`);
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.getByRole("button", { name: `Send ${title}` }).click();
  await item.getByText("Copy a link").click();
  await item.getByRole("button", { name: "Get link" }).click();
  await expect(page.getByText("Link ready to copy")).toBeVisible();
  const link = await item.getByLabel("Link to send").inputValue();
  expect(link).toMatch(/\/m\/[A-Za-z0-9]{12}$/);
  await expect(item).toContainText("sent 1");
  await expectNoHorizontalScroll(page);

  // The link opens for anyone, without signing in.
  const anon = await page.context().browser()!.newContext();
  const res = await anon.request.get(new URL(new URL(link).pathname, page.url()).toString());
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  expect((await res.body()).toString()).toBe("%PDF-1.4 retail case");
  await anon.close();
});
