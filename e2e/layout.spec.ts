import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers";

// Layout regressions found in a first-run UX audit: list cards that ended at the window while
// their rows ran on below them, and modal forms whose Save button scrolled out of reach.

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
  await page.goto("/pipeline?view=list");
  const head = page.getByTestId("deal-list-head");
  for (const name of ["Deal", "Stage", "Grade", "Value", "Weighted", "Owner", "Close"]) {
    await expect(head.getByText(name, { exact: true })).toBeVisible();
  }
});
