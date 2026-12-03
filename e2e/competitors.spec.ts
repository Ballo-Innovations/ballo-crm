import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E15-07: a manager writes a battlecard, a rep names that competitor on a deal and reads the
// card in the deal drawer, and Intelligence shows the win rate against it. Desktop and 390px.
const TAG = `E2ECP${Date.now().toString(36)}`.toUpperCase();
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

test.afterAll(async () => {
  const deals = await db.opportunity.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = deals.map((d) => d.id);
  const rivals = await db.competitor.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  await db.auditLog.deleteMany({
    where: { entityId: { in: [...ids, ...rivals.map((r) => r.id)] } },
  });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.competitor.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

test("a battlecard is written, named on a deal and read there", async ({ page }, info) => {
  test.slow();
  const name = `${TAG} ${suffix(info)} Rival`;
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
      productCodes: [],
    },
  });

  // Write the card on the Competitors page.
  await signIn(page);
  await page.goto("/competitors");
  await page.getByRole("button", { name: "Add competitor" }).first().click();
  const form = page.getByRole("form", { name: "New competitor" });
  await form.getByRole("button", { name: "Add competitor" }).click();
  await expect(form.getByText("Name the competitor.")).toBeVisible();
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Their strengths").fill("Cheap wireless links");
  await form.getByLabel("How we win against them").fill("Lead with the four-hour fix time");
  await form.getByRole("button", { name: "Add competitor" }).click();
  await expect(page.getByText(`${name} added`)).toBeVisible();
  await expect(page.locator("[data-competitor-name]", { hasText: name })).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Name it on the deal and read the card in the drawer.
  await page.goto(`/pipeline?open=${deal.id}`);
  const panel = page.getByRole("region", { name: "Competitors" });
  await expect(panel.getByText("No competitor named on this deal.")).toBeVisible({
    timeout: 20_000,
  });
  await panel.getByLabel("Name a competitor").selectOption({ label: name });
  await panel.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText(`${name} named on the deal`)).toBeVisible();
  const card = panel.locator(`[data-battlecard="${name}"]`);
  await expect(card).toContainText("Cheap wireless links");
  await expect(card).toContainText("Lead with the four-hour fix time");
  await expect(card).toContainText("Not written yet");
  const saved = await db.opportunity.findUniqueOrThrow({
    where: { id: deal.id },
    select: { competitorPresent: true },
  });
  expect(saved.competitorPresent).toBe(true);

  // Remove it again: the flag clears.
  await card.getByRole("button", { name: `Remove ${name} from the deal` }).click();
  await expect(panel.getByText("No competitor named on this deal.")).toBeVisible();
  await expect
    .poll(
      async () =>
        (await db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).competitorPresent,
    )
    .toBe(false);

  // Win the deal with the competitor named: Intelligence counts it.
  await db.opportunity.update({
    where: { id: deal.id },
    data: {
      stage: "CLOSED_WON",
      closeDate: new Date("2026-02-10T00:00:00Z"),
      competitors: {
        create: {
          competitorId: (await db.competitor.findFirstOrThrow({ where: { name } })).id,
        },
      },
    },
  });
  await page.goto("/intelligence?cfrom=2026-02-01&cto=2026-02-28");
  const rates = page.locator("[data-win-rates]");
  const row = rates.locator(`[data-win-rate="${name}"]`);
  await expect(row.locator("[data-with]")).toHaveText("100%", { timeout: 20_000 });
  await expect(rates.getByLabel("From")).toHaveValue("2026-02-01");
  await expectNoHorizontalScroll(page);
});
