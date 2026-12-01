import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E1-04: the Kanban board. Each test builds its own account and deals under a tag, and the
// board is searched by that tag so other data never interferes.
const db = new PrismaClient();
const TAG = `e2e-kb-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const ids = (
    await db.opportunity.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((o) => o.id);
  await db.auditLog.deleteMany({ where: { entity: "Opportunity", entityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

/** One account with two deals: a Gold one in Qualify and a Bronze one in Propose. */
async function seed(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  const make = (
    name: string,
    stage: "QUALIFY" | "PROPOSE",
    grade: "GOLD" | "BRONZE",
    amount: number,
  ) =>
    db.opportunity.create({
      data: {
        name: `${prefix} ${name}`,
        accountId: account.id,
        ownerId: admin.id,
        stage,
        grade,
        amount,
        weightedValue: Math.round(amount * (stage === "QUALIFY" ? 0.1 : 0.5)),
        closeDate: new Date("2027-01-31"),
      },
    });
  const racks = await make("Racks", "QUALIFY", "GOLD", 1_000_000_00);
  const fibre = await make("Fibre", "PROPOSE", "BRONZE", 3_000_000_00);
  return { racks, fibre };
}

const column = (page: Page, stage: string) =>
  page.getByRole("region", { name: stage, exact: true });
const card = (scope: Page | Locator, prefix: string, name: string) =>
  scope.getByRole("button", { name: new RegExp(`^${prefix} ${name},`) });
const stageOf = async (id: string) =>
  (await db.opportunity.findUniqueOrThrow({ where: { id } })).stage;

async function openBoard(page: Page, prefix: string) {
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
}

test("shows the four stages with counts and totals, and filters by grade", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}-a${info.repeatEachIndex}${info.retry}`;
  await seed(prefix);
  await openBoard(page, prefix);

  for (const stage of ["Qualify", "Discover", "Propose", "Negotiate"]) {
    await expect(column(page, stage)).toBeAttached();
  }
  const propose = column(page, "Propose");
  await expect(card(propose, prefix, "Fibre")).toBeAttached();
  await expect(propose.getByTestId("column-count")).toHaveText("1");
  await expect(propose.getByTestId("column-totals")).toHaveText("K3M · w K1.5M");

  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("checkbox", { name: "Gold", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/grade=GOLD/);
  await expect(card(page, prefix, "Fibre")).toHaveCount(0);
  await expect(card(column(page, "Qualify"), prefix, "Racks")).toBeAttached();
  await expectNoHorizontalScroll(page);
});

test("arrow keys move a card a stage, totals follow, and Undo puts it back", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}-b${info.repeatEachIndex}${info.retry}`;
  const { racks } = await seed(prefix);
  await openBoard(page, prefix);

  await expect(async () => {
    await card(page, prefix, "Racks").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByText("Moved to Discover", { exact: true })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  const discover = column(page, "Discover");
  await expect(card(discover, prefix, "Racks")).toBeAttached();
  await expect(discover.getByTestId("column-totals")).toHaveText("K1M · w K250K");
  await expect(column(page, "Qualify").getByTestId("column-count")).toHaveText("0");
  await expect.poll(() => stageOf(racks.id)).toBe("DISCOVER");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card(column(page, "Qualify"), prefix, "Racks")).toBeAttached();
  await expect.poll(() => stageOf(racks.id)).toBe("QUALIFY");
});

async function pickUp(page: Page, from: Locator) {
  const a = await from.boundingBox();
  if (!a) throw new Error("card not visible");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 5 });
}

async function dropOn(page: Page, to: Locator) {
  const b = await to.boundingBox();
  if (!b) throw new Error("target not visible");
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 80), { steps: 15 });
  await page.mouse.up();
}

test("dragging moves a deal, and dropping on Lost asks for a reason", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a pointer gesture; phones use the arrow keys");
  const prefix = `${TAG}-${info.project.name}-c${info.repeatEachIndex}${info.retry}`;
  const { racks, fibre } = await seed(prefix);
  await openBoard(page, prefix);
  await page.waitForLoadState("networkidle");

  await pickUp(page, card(page, prefix, "Racks"));
  await dropOn(page, column(page, "Negotiate"));
  await expect(page.getByText("Moved to Negotiate", { exact: true })).toBeVisible();
  await expect(card(column(page, "Negotiate"), prefix, "Racks")).toBeAttached();
  await expect.poll(() => stageOf(racks.id)).toBe("NEGOTIATE");

  // The Lost zone appears only while dragging.
  await pickUp(page, card(page, prefix, "Fibre"));
  const lostZone = page.getByRole("region", { name: "Drop here to mark as lost" });
  await expect(lostZone).toBeVisible();
  await dropOn(page, lostZone);

  const dialog = page.getByRole("alertdialog", { name: `Mark ${prefix} Fibre as lost?` });
  await dialog.getByRole("button", { name: "Mark as lost" }).click();
  await expect(dialog.getByText("Pick a reason.")).toBeVisible();
  await dialog.getByRole("radio", { name: "Price" }).click();
  await dialog.getByLabel("Note (optional)").fill("Went with a cheaper rack");
  await dialog.getByRole("button", { name: "Mark as lost" }).click();
  await expect(page.getByText("Marked as lost", { exact: true })).toBeVisible();
  await expect(card(page, prefix, "Fibre")).toHaveCount(0);
  await expect
    .poll(
      async () => (await db.opportunity.findUniqueOrThrow({ where: { id: fibre.id } })).lostReason,
    )
    .toBe("Price: Went with a cheaper rack");
});

test("a search with no deals says so", async ({ page }, info) => {
  // With no open deals at all the page shows "No deals yet" instead, so make sure there are some.
  await seed(`${TAG}-${info.project.name}-d${info.repeatEachIndex}${info.retry}`);
  await signIn(page);
  await page.goto(`/pipeline?q=${TAG}-nothing-matches`);
  await expect(page.getByRole("heading", { name: "No deals match" })).toBeVisible();
});

test("on desktop each column scrolls its own cards and the page stays put", async ({
  page,
}, info) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "desktop layout only");
  const prefix = `${TAG}-${info.project.name}-s${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Lusaka Rails`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.opportunity.createMany({
    data: Array.from({ length: 20 }, (_, i) => ({
      name: `${prefix} Deal ${i}`,
      accountId: account.id,
      ownerId: admin.id,
      stage: "QUALIFY" as const,
      grade: "SILVER" as const,
      amount: 1_000_000_00,
      weightedValue: 100_000_00,
      closeDate: new Date("2027-01-31"),
    })),
  });
  await openBoard(page, prefix);

  const list = column(page, "Qualify").getByTestId("column-cards");
  const header = column(page, "Qualify").getByTestId("column-count");
  const before = await header.boundingBox();
  await list.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.locator("#main").evaluate((el) => el.scrollTop)).toBe(0);
  expect((await header.boundingBox())?.y).toBe(before?.y);
});
