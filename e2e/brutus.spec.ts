import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// Brutus copilot shell (docs/03-design/01-design-system.md "Brutus"): a launcher opens a docked
// island beside the panel (a bottom sheet on phones); it closes with the X, Escape or ⌘J.
test.beforeEach(async ({ page }) => {
  await page.goto("/login?callbackUrl=%2Fpipeline");
  await signIn(page);
  await expect(page).toHaveURL(/\/pipeline$/);
});

test("the launcher opens the Brutus island and the close button shuts it", async ({ page }) => {
  const island = page.getByRole("region", { name: "Brutus" });
  await expect(island).toBeHidden();
  // One launcher per width (a floating pill on desktop, a top-bar button on phones): the other
  // is not mounted, so no hidden avatar animates in the background.
  await expect(page.getByRole("button", { name: "Ask Brutus" })).toHaveCount(1);

  await page.getByRole("button", { name: "Ask Brutus" }).click();
  await expect(island).toBeVisible();
  await expect(island.getByRole("heading", { name: "Ask Brutus" })).toBeVisible();
  await expect(island.getByRole("button", { name: "Which deals need attention?" })).toBeVisible();
  await expect(island.getByLabel("Ask Brutus")).toBeFocused();
  await expectNoHorizontalScroll(page);

  await island.getByRole("button", { name: "Close Brutus" }).click();
  await expect(island).toBeHidden();
});

test.describe("desktop", () => {
  // Phones get a bottom sheet; skipped before sign-in so it costs nothing there.
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 768, "phones get a bottom sheet");

  test("the island docks beside the panel instead of covering it", async ({ page }) => {
    const main = page.locator("#main");
    const before = (await main.boundingBox())!.width;
    await page.getByRole("button", { name: "Ask Brutus" }).click();
    const island = page.getByRole("region", { name: "Brutus" });
    await expect(island).toBeVisible();
    await expect.poll(async () => (await main.boundingBox())!.width).toBeLessThan(before - 300);
    const panelRight = (await main.boundingBox())!;
    const islandBox = (await island.boundingBox())!;
    expect(islandBox.x).toBeGreaterThanOrEqual(panelRight.x + panelRight.width);
  });
});

test("asking shows the question, a working status, then a reply in Brutus's bubble", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Ask Brutus" }).click();
  const island = page.getByRole("region", { name: "Brutus" });
  await island.getByLabel("Ask Brutus").fill("Which deals close this month?");
  await island.getByRole("button", { name: "Send" }).click();

  await expect(island.getByText("Which deals close this month?")).toBeVisible();
  await expect(island.getByRole("status")).toBeVisible();
  await expect(island.getByText(/can't answer questions here yet/)).toBeVisible();
  await expect(island.getByRole("status")).toBeHidden();

  await island.getByRole("button", { name: "New chat" }).click();
  await expect(island.getByRole("heading", { name: "Ask Brutus" })).toBeVisible();
});

test("Escape and the keyboard shortcut toggle Brutus", async ({ page }) => {
  const island = page.getByRole("region", { name: "Brutus" });
  await page.keyboard.press("ControlOrMeta+j");
  await expect(island).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(island).toBeHidden();
});
