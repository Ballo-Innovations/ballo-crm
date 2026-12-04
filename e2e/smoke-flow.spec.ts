import { expect, test, type Locator, type Page } from "@playwright/test";

import { signIn, waitForHydration } from "./helpers";

// E10-04: the smoke test - sign in, drag a deal on the Kanban, open its score drawer, and take a
// contract through the e-signature flow. It uses the UI and the seeded data only (no database
// access), so it also runs against a deployed app:
//   E2E_BASE_URL=https://<dev host> pnpm test:smoke
// It leaves the board as it found it (Undo after the drag). The signed contract it creates is
// marked "Smoke" so it is easy to recognise on a shared environment.
test.describe.configure({ mode: "serial" });

const column = (page: Page, stage: string) =>
  page.getByRole("region", { name: stage, exact: true });

async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 5 });
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 80), { steps: 15 });
  await page.mouse.up();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const desktopOnly = () =>
  test.skip(test.info().project.name !== "desktop", "one pass is enough for a smoke test");

test("@smoke sign in, drag a deal, open its score drawer", async ({ page }) => {
  desktopOnly();
  test.slow();
  await signIn(page);
  await page.goto("/pipeline");
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();

  // Kanban drag: the first Qualify deal to Propose, then Undo so the data is unchanged.
  const first = column(page, "Qualify").getByRole("button").filter({ hasText: /\S/ }).first();
  const label = (await first.getAttribute("aria-label"))!;
  const dealName = label.split(",")[0]!;
  const card = (scope: Page | Locator) =>
    scope.getByRole("button", { name: new RegExp(`^${escape(dealName)},`) }).first();
  await waitForHydration(first);
  await drag(page, first, column(page, "Propose"));
  await expect(page.getByText("Moved to Propose", { exact: true })).toBeVisible();
  await expect(card(column(page, "Propose"))).toBeAttached();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card(column(page, "Qualify"))).toBeAttached();

  // Score drawer: the card opens the deal in place, and the Score tab explains the number.
  await card(column(page, "Qualify")).click();
  await expect(page).toHaveURL(/open=/, { timeout: 20_000 });
  const drawer = page.getByRole("dialog", { name: dealName });
  await expect(drawer.getByRole("heading", { level: 2, name: dealName })).toBeVisible();
  await drawer.getByRole("tab", { name: "Score" }).click();
  const panel = page.getByRole("tabpanel", { name: "Score" });
  await expect(panel.getByTestId("score-value")).toHaveText(/^\d{1,3}$/);
  await expect(panel.getByTestId("score-grade")).toHaveText(/^(Platinum|Gold|Silver|Bronze)$/);
  await expect(panel.getByTestId("factor-stage")).toContainText("Stage:");
});

test("@smoke a contract is generated, sent and signed", async ({ page, browser }) => {
  desktopOnly();
  test.slow();
  const customer = `Smoke ${new Date().toISOString().slice(0, 16)} Kafue Mills`;
  await signIn(page);
  await page.goto("/contracts");
  await expect(page.getByRole("heading", { level: 1, name: "Contracts" })).toBeVisible();

  await page.getByRole("button", { name: "New from template" }).first().click();
  const modal = page.getByRole("dialog", { name: "New contract" });
  await modal.getByRole("radio", { name: "Master Services Agreement" }).click();
  await modal.locator("select[name=accountId]").selectOption({ index: 1 });
  await modal.getByRole("button", { name: "Next: details" }).click();
  await modal.getByLabel("Customer name").fill(customer);
  await modal.getByLabel("Services").fill("Colocation");
  await modal.getByLabel("Annual value", { exact: true }).fill("100,000");
  await modal.getByLabel("Customer signatory").fill("Ruth Phiri");
  await modal.getByLabel("Signatory title").fill("Chief Financial Officer");
  await modal.getByRole("button", { name: "Preview" }).click();
  await expect(modal.locator("[data-contract-text]")).not.toContainText("{{");
  await modal.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft contract saved")).toBeVisible();

  const detail = page.getByRole("dialog").filter({ has: page.locator("[data-status-title]") });
  const status = detail.locator("[data-status-title]");
  await detail.getByRole("button", { name: "Generate PDF" }).click();
  await expect(status).toHaveText("The PDF is ready");

  await detail.getByRole("button", { name: "Send for signature" }).click();
  const form = detail.getByRole("form", { name: "Send for signature" });
  await form.getByLabel("Signer 1 name").fill("Ruth Phiri");
  await form.getByLabel("Signer 1 email").fill("ruth@kafuemills.example");
  await form.getByRole("button", { name: "Send", exact: true }).click();
  await expect(status).toHaveText("Waiting for 1 signature");
  const link = (await detail.locator("[data-sign-link]").getAttribute("data-sign-link"))!;

  // The signer opens the link without an account, draws, agrees and signs.
  const signer = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
  const sp = await signer.newPage();
  await sp.goto(new URL(link).pathname);
  const box = (await sp.locator("[data-signature-pad]").boundingBox())!;
  await sp.mouse.move(box.x + 30, box.y + 100);
  await sp.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await sp.mouse.move(box.x + 30 + i * 15, box.y + 100 - (i % 3) * 18, { steps: 2 });
  }
  await sp.mouse.up();
  await sp.getByText("I agree to sign this contract electronically").click();
  await sp.getByRole("button", { name: "Sign contract" }).click();
  await expect(sp.getByText("The contract is signed.")).toBeVisible();
  await signer.close();

  await page.reload();
  await expect(status).toHaveText("Signed by everyone");
  const signed = await detail.getByRole("link", { name: "Signed PDF" }).getAttribute("href");
  expect((await (await page.request.get(signed!)).body()).subarray(0, 5).toString()).toBe("%PDF-");
});
