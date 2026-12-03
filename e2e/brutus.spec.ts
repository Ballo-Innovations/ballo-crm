import { expect, test } from "@playwright/test";

import { db, withRole } from "./db";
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

test("asking shows the question, a working status, then an answer from the records", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Ask Brutus" }).click();
  const island = page.getByRole("region", { name: "Brutus" });
  await island.getByLabel("Ask Brutus").fill("Summarise my pipeline");
  await island.getByRole("button", { name: "Send" }).click();

  await expect(island.getByText("Summarise my pipeline", { exact: true })).toBeVisible();
  await expect(island.getByText(/^You have \d+ open deals? worth K/)).toBeVisible();
  await expect(island.getByRole("status")).toBeHidden();
  await expect(island.getByText(/can't answer questions here yet/)).toHaveCount(0);

  await island.getByRole("button", { name: "New chat" }).click();
  await expect(island.getByRole("heading", { name: "Ask Brutus" })).toBeVisible();
});

test("a starter question lists Focus List deals that open in the drawer", async ({ page }) => {
  await page.getByRole("button", { name: "Ask Brutus" }).click();
  const island = page.getByRole("region", { name: "Brutus" });
  await island.getByRole("button", { name: "Which deals need attention?" }).click();

  await expect(island.getByText(/^Start with (this deal|these \d+ deals)/)).toBeVisible();
  const records = island.getByRole("list", { name: "Records" }).first();
  const first = records.getByRole("link").first();
  await expect(first).toBeVisible();
  const href = await first.getAttribute("href");
  expect(href).toMatch(/^\/pipeline\?open=/);

  // A follow-up chip asks about the top deal's grade.
  const why = island.getByRole("button", { name: /^Why is .+\?$/ });
  await expect(why).toBeVisible();
  await why.click();
  await expect(
    island.getByText(/ is (Platinum|Gold|Silver|Bronze) at \d+ out of 100\./),
  ).toBeVisible();

  await first.click();
  // The deal opens in its drawer, and the URL names it so the view can be shared.
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(href!.replace(/[?]/g, "\\?")));
  await expectNoHorizontalScroll(page);
});

test.describe("desktop, with a record open", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 768, "a record fills a phone screen");

  test("Brutus stays usable beside an open deal and answers about it", async ({ page }) => {
    await page.getByRole("button", { name: "Ask Brutus" }).click();
    const island = page.getByRole("region", { name: "Brutus" });
    await island.getByRole("button", { name: "Which deals need attention?" }).click();
    const first = island.getByRole("list", { name: "Records" }).first().getByRole("link").first();
    const name = (await first.locator("span > span").first().innerText()).trim();
    await first.click();
    await expect(page.getByRole("dialog", { name })).toBeVisible();

    await island.getByRole("button", { name: "New chat" }).click();
    await island.getByRole("button", { name: "Why does this deal have its grade?" }).click();
    await expect(
      island.getByText(
        new RegExp(
          `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is (Platinum|Gold|Silver|Bronze) at \\d+ out of 100\\.`,
        ),
      ),
    ).toBeVisible();

    // Escape closes the deal first; Brutus stays open until the next one.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name })).toBeHidden();
    await expect(island).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(island).toBeHidden();
  });
});

test.describe("phone, with a record open", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 768, "desktop docks Brutus beside it");

  test("the record's own Brutus button opens Brutus over it and answers about it", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Ask Brutus" }).click();
    const island = page.getByRole("region", { name: "Brutus" });
    await island.getByRole("button", { name: "Which deals need attention?" }).click();
    const first = island.getByRole("list", { name: "Records" }).first().getByRole("link").first();
    const name = (await first.locator("span > span").first().innerText()).trim();
    // Following a record closes the sheet; the record fills the screen.
    await first.click();
    const record = page.getByRole("dialog", { name });
    await expect(record).toBeVisible();
    await expect(island).toBeHidden();

    await record.getByRole("button", { name: "Ask Brutus about this record" }).click();
    await expect(island).toBeVisible();
    await island.getByRole("button", { name: "New chat" }).click();
    await island.getByRole("button", { name: "Why does this deal have its grade?" }).click();
    await expect(
      island.getByText(
        new RegExp(
          `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is (Platinum|Gold|Silver|Bronze) at \\d+ out of 100\\.`,
        ),
      ),
    ).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Closing Brutus leaves the record where it was.
    await island.getByRole("button", { name: "Close Brutus" }).click();
    await expect(island).toBeHidden();
    await expect(record).toBeVisible();
  });
});

test("a question outside the records gets a plain reply and suggestions, not an error", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Ask Brutus" }).click();
  const island = page.getByRole("region", { name: "Brutus" });
  await island.getByLabel("Ask Brutus").fill("blorp");
  await island.getByRole("button", { name: "Send" }).click();
  await expect(island.getByText(/^That's outside what I can see/)).toBeVisible();
  await expect(island.getByRole("button", { name: "Summarise my pipeline" })).toBeVisible();
});

test("Escape and the keyboard shortcut toggle Brutus", async ({ page }) => {
  const island = page.getByRole("region", { name: "Brutus" });
  await page.keyboard.press("ControlOrMeta+j");
  await expect(island).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(island).toBeHidden();
});

// ---------- Agentic Brutus (E5-09, ADR-006) ----------
// e2e/fake-brutus.mjs plays Brutus's crm-agent-turn for the messages below; every tool still
// runs in the app as the signed-in user. Writes wait for Confirm.

test.describe("agentic Brutus", () => {
  test.slow();
  // The scripted Brutus starts with the app Playwright starts (playwright.config.ts). An app
  // started elsewhere (E2E_BASE_URL, such as `pnpm verify --server`) has no Brutus to talk to
  // unless it was pointed at one and E2E_FAKE_BRUTUS says so.
  test.skip(
    Boolean(process.env.E2E_BASE_URL) && !process.env.E2E_FAKE_BRUTUS,
    "needs the app wired to e2e/fake-brutus.mjs",
  );
  const TAG = `agent${Date.now().toString(36)}`;

  test.afterAll(async () => {
    await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
    await db.$disconnect();
  });

  /** A fresh Qualify deal for this test, so parallel projects never move each other's. */
  async function freshDeal(prefix: string) {
    const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
    const account = await db.account.findFirstOrThrow({ orderBy: { name: "asc" } });
    return db.opportunity.create({
      data: {
        name: `${prefix} Edge routers`,
        accountId: account.id,
        ownerId: admin.id,
        amount: 75_000_00,
        stage: "QUALIFY",
        closeDate: new Date("2027-06-30"),
      },
      include: { account: { select: { name: true } } },
    });
  }

  async function open(page: import("@playwright/test").Page) {
    await page.getByRole("button", { name: "Ask Brutus" }).click();
    const island = page.getByRole("region", { name: "Brutus" });
    await expect(island).toBeVisible({ timeout: 60_000 });
    return island;
  }

  test("a read answer shows what Brutus checked and figures from the records", async ({ page }) => {
    const island = await open(page);
    await island.getByLabel("Ask Brutus").fill("How is my pipeline looking?");
    await island.getByRole("button", { name: "Send" }).click();

    await expect(island.getByText(/^\d+ open deals worth K/)).toBeVisible({ timeout: 60_000 });
    await expect(island.getByRole("list", { name: "What Brutus checked" })).toContainText(
      "Looking up your pipeline",
    );
    await expect(island.getByRole("button", { name: "Which deals need attention?" })).toBeVisible({
      timeout: 60_000,
    });
    await expectNoHorizontalScroll(page);
  });

  test("a proposed move waits for Confirm, then the deal moves", async ({ page }, info) => {
    const deal = await freshDeal(`${TAG}-${info.project.name}-c${info.retry}`);
    const island = await open(page);
    await island.getByLabel("Ask Brutus").fill(`Move ${deal.name} to Negotiate`);
    await island.getByRole("button", { name: "Send" }).click();

    const card = island.getByRole("group", { name: "Proposed change" });
    await expect(card).toContainText(`Move ${deal.account.name} - ${deal.name} to Negotiate?`, {
      timeout: 60_000,
    });
    // Nothing has changed before the tap.
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).stage).toBe(
      "QUALIFY",
    );
    await expectNoHorizontalScroll(page);

    await card.getByRole("button", { name: "Confirm" }).click();
    await expect(card).toContainText(`${deal.name} is now in Negotiate.`, { timeout: 60_000 });
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await expect
      .poll(async () => (await db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).stage)
      .toBe("NEGOTIATE");

    // The change shows in the app: the deal opens from the reply, in its new stage.
    const link = island.getByRole("link", { name: new RegExp(deal.name) }).first();
    await link.click();
    const drawer = page.getByRole("dialog", { name: deal.name });
    await expect(drawer.getByRole("radio", { name: "Negotiate" })).toBeChecked({ timeout: 60_000 });
  });

  test("Cancel leaves the deal as it was", async ({ page }, info) => {
    const deal = await freshDeal(`${TAG}-${info.project.name}-x${info.retry}`);
    const island = await open(page);
    await island.getByLabel("Ask Brutus").fill(`Move ${deal.name} to Propose`);
    await island.getByRole("button", { name: "Send" }).click();
    const card = island.getByRole("group", { name: "Proposed change" });
    await expect(card).toContainText("to Propose?", { timeout: 60_000 });
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toContainText("Cancelled", { timeout: 60_000 });
    await expect(card.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: deal.id } })).stage).toBe(
      "QUALIFY",
    );
  });

  test("with Brutus unreachable, the rules still answer", async ({ page }) => {
    const island = await open(page);
    await island.getByLabel("Ask Brutus").fill("Brutus is offline: summarise my pipeline");
    await island.getByRole("button", { name: "Send" }).click();
    await expect(island.getByText(/^You have \d+ open deals? worth K/)).toBeVisible({
      timeout: 60_000,
    });
    await expect(island.getByRole("group", { name: "Proposed change" })).toHaveCount(0);
  });
});
