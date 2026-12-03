import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E15-08: a manager writes a discovery guide and an objection on the Playbook page; on a deal
// the rep ticks a question off with the answer, finds the objection, and a deal whose product
// has no guide says so. Desktop and 390px.
const TAG = `E2EPB${Date.now().toString(36)}`.toUpperCase();
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

test.afterAll(async () => {
  const deals = await db.opportunity.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = deals.map((d) => d.id);
  await db.engagementEvent.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.objection.deleteMany({ where: { text: { startsWith: TAG } } });
  await db.discoveryGuide.deleteMany({ where: { productCode: { startsWith: TAG } } });
  await db.product.deleteMany({ where: { code: { startsWith: TAG } } });
  await db.$disconnect();
});

async function seedDeal(info: TestInfo, code: string, label: string) {
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} ${label} Co`, sector: "RETAIL", ownerId: owner.id },
  });
  return db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} ${suffix(info)} ${label} deal`,
      amount: 100,
      stage: "DISCOVER",
      closeDate: new Date("2030-06-30"),
      ownerId: owner.id,
      productCodes: [code],
    },
  });
}

test("a guide and an objection are written, then used on a deal", async ({ page }, info) => {
  test.slow();
  const code = `${TAG}${suffix(info)}`.slice(0, 20);
  const product = `Edge Link ${code}`;
  const bare = `${code}N`.slice(0, 20);
  await db.product.create({
    data: { code, name: product, category: "Connectivity", listPrice: 1_200_000 },
  });
  await db.product.create({
    data: { code: bare, name: `Bare ${bare}`, category: "Connectivity", listPrice: 1_000_000 },
  });
  const deal = await seedDeal(info, code, "Guided");
  const empty = await seedDeal(info, bare, "Unguided");
  const objection = `${TAG} ${suffix(info)} We cannot afford the edge link.`;

  await signIn(page);
  await page.goto("/playbook?open=new-guide");
  const guide = page.getByRole("form", { name: "New discovery guide" });
  await guide.getByLabel("Product").selectOption({ label: product });
  await guide.getByLabel("Stage").selectOption({ label: "Discover" });
  await guide.getByLabel("Questions, one a line").fill("How many sites?\nWhat speed at peak?");
  await guide.getByRole("button", { name: "Save guide" }).click();
  await expect(page.getByText("Guide saved")).toBeVisible();
  await expect(page.locator(`[data-guide="${code}:DISCOVER"]`)).toBeVisible();

  await page.goto("/playbook?open=new-objection");
  const form = page.getByRole("form", { name: "New objection" });
  await form.getByRole("button", { name: "Add objection" }).click();
  await expect(form.getByText("Write the objection as a buyer says it.")).toBeVisible();
  await form.getByLabel("What the buyer says").fill(objection);
  await form.getByLabel("The approved answer").fill("Start with one site and add the rest later.");
  await form.getByLabel("Product (optional)").selectOption({ label: product });
  await form.getByRole("button", { name: "Add objection" }).click();
  await expect(page.getByText("Objection added")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // On the deal: tick a question off with what the buyer said.
  await page.goto(`/pipeline?open=${deal.id}`);
  const discovery = page.getByRole("region", { name: "Discovery" });
  await expect(discovery.locator("[data-discovery-progress]")).toHaveText("0 of 2 asked", {
    timeout: 20_000,
  });
  await discovery.getByRole("button", { name: "Tick off: How many sites?" }).click();
  await discovery.getByPlaceholder("What the buyer said").fill("Three branches and head office");
  await discovery.getByRole("button", { name: "Save answer" }).click();
  await expect(page.getByText("Answer saved")).toBeVisible();
  await expect(discovery.locator("[data-discovery-progress]")).toHaveText("1 of 2 asked");
  await expect(discovery.getByText("Three branches and head office")).toBeVisible();
  await expect
    .poll(() =>
      db.engagementEvent.count({
        where: { opportunityId: deal.id, title: "Discovery: How many sites?" },
      }),
    )
    .toBe(1);

  // Search the deal's objections.
  const objections = page.getByRole("region", { name: "Objections" });
  await objections.getByLabel("Search objections").fill("afford");
  const hit = objections.locator(`[data-objection-hit="${objection}"]`);
  await expect(hit).toBeVisible();
  await hit.locator("summary").click();
  await expect(hit.getByText("Start with one site and add the rest later.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // A deal whose product has no guide says so honestly.
  await page.goto(`/pipeline?open=${empty.id}`);
  await expect(
    page.getByRole("region", { name: "Discovery" }).locator("[data-discovery-empty]"),
  ).toContainText("No discovery guide for these products at Discover yet.", { timeout: 20_000 });
});
