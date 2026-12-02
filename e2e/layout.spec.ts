import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers";
import { db, withRole } from "./db";

// Layout regressions found in a first-run UX audit: list cards that ended at the window while
// their rows ran on below them, and modal forms whose Save button scrolled out of reach.
// CI's seed has accounts but no leads or deals, so the spec adds its own and removes them.
const TAG = `e2e-lay-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.beforeAll(async () => {
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  await db.lead.createMany({
    data: Array.from({ length: 12 }, (_, i) => ({
      company: `${TAG} Lead ${i}`,
      contactName: `Contact ${i}`,
    })),
  });
  const account = await db.account.create({
    data: { name: `${TAG} Chirundu Freight`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.opportunity.create({
    data: {
      name: `${TAG} Fibre`,
      accountId: account.id,
      ownerId: admin.id,
      stage: "QUALIFY",
      amount: 1_000_000_00,
      weightedValue: 100_000_00,
      closeDate: new Date("2027-01-31"),
    },
  });
  await db.engagementEvent.create({
    data: {
      accountId: account.id,
      type: "CALL",
      title: `${TAG} Intro call`,
      occurredAt: new Date(),
    },
  });
});

test.afterAll(async () => {
  await db.engagementEvent.deleteMany({ where: { title: { startsWith: TAG } } });
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

/** How far a list card's content runs past the card's own bottom edge, in pixels. */
async function overflowOfListCard(page: Page) {
  return page
    .locator("main section.bg-card")
    .first()
    .evaluate((card) => {
      return card.scrollHeight - card.clientHeight;
    });
}

test.describe("list cards", () => {
  // A short window makes even the CI seed's few rows taller than the screen.
  test.use({ viewport: { width: 1280, height: 360 } });

  for (const path of ["/accounts", "/leads"]) {
    test(`the card on ${path} grows with its rows instead of ending at the window`, async ({
      page,
    }) => {
      await signIn(page);
      await page.goto(path);
      await expect(page.getByRole("table").first()).toBeVisible();
      expect(await overflowOfListCard(page)).toBeLessThanOrEqual(1);
    });
  }
});

test.describe("phone list header", () => {
  // The add button used to share a row with search, squeezing it until its placeholder was cut;
  // now the filters take the row and the button wraps below.
  test.use({ viewport: { width: 390, height: 844 } });

  for (const [path, label] of [
    ["/leads", "Search leads"],
    ["/engagement", "Search engagement"],
  ] as const) {
    test(`search on ${path} gets the full width on a phone`, async ({ page }) => {
      await signIn(page);
      await page.goto(path);
      const box = await page
        .getByRole("searchbox", { name: label })
        .or(page.getByLabel(label))
        .first();
      await expect(box).toBeVisible();
      const pill = await box.evaluate((el) => el.closest("label")!.getBoundingClientRect().width);
      expect(pill).toBeGreaterThanOrEqual(300);
    });
  }
});

test.describe("modal forms", () => {
  test.use({ viewport: { width: 1280, height: 600 } });

  test("Save stays in view at the bottom of a long form, Cancel on its left", async ({ page }) => {
    await signIn(page);
    await page.goto("/leads?open=new");
    const dialog = page.getByRole("dialog", { name: "New lead" });
    const save = dialog.getByRole("button", { name: "Save lead" });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    await expect(save).toBeInViewport();
    const [s, c, d] = await Promise.all([
      save.boundingBox(),
      cancel.boundingBox(),
      dialog.boundingBox(),
    ]);
    expect(c!.x).toBeLessThan(s!.x);
    // pinned to the dialog's bottom edge, not somewhere in the scrolled body
    expect(d!.y + d!.height - (s!.y + s!.height)).toBeLessThan(40);
  });

  test("a line appears under the title once the body scrolls", async ({ page }) => {
    await signIn(page);
    await page.goto("/leads?open=new");
    const dialog = page.getByRole("dialog", { name: "New lead" });
    const header = dialog.locator("[data-drawer-header]");
    const lineColour = () => header.evaluate((el) => getComputedStyle(el).borderBottomColor);
    const before = await lineColour();
    await dialog.getByLabel("Notes (optional)").scrollIntoViewIfNeeded();
    await expect.poll(lineColour).not.toBe(before);
  });
});

test("the pipeline list view names its columns", async ({ page }, info) => {
  test.skip(info.project.name.startsWith("mobile"), "phones show labelled rows, not columns");
  await signIn(page);
  await page.goto(`/pipeline?view=list&q=${encodeURIComponent(TAG)}`);
  const head = page.getByTestId("deal-list-head");
  for (const name of ["Deal", "Stage", "Grade", "Value", "Weighted", "Owner", "Close"]) {
    await expect(head.getByText(name, { exact: true })).toBeVisible();
  }
});
