import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E18-05: an admin adds a webhook endpoint (refused for a private address), copies the secret
// shown once, sends a test event and reads it in the delivery log, switches it off, deletes it.
const TAG = `e2ewh${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.beforeAll(async () => {
  // The empty state is part of the walk: this spec owns the demo organisation's endpoints.
  await db.webhookEndpoint.deleteMany({ where: { organisationId: DEMO_ORG_ID } });
});

test.afterAll(async () => {
  await db.webhookEndpoint.deleteMany({ where: { url: { contains: TAG } } });
  await db.$disconnect();
});

test("add an endpoint, send a test event, read the log, switch it off and delete it", async ({
  page,
}, info) => {
  test.slow();
  const host = `${TAG}-${info.project.name}${info.retry}.invalid`;
  await signIn(page);
  await page.goto("/settings?tab=webhooks");
  await expect(page.getByText("No webhook endpoints yet")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await expect(async () => {
    await page.getByRole("button", { name: "Add endpoint" }).first().click();
    await expect(page.getByRole("form", { name: "New webhook endpoint" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  const form = page.getByRole("form", { name: "New webhook endpoint" });

  // Nothing filled in: both fields say what they need.
  await form.getByRole("button", { name: "Add endpoint" }).click();
  await expect(form.getByText("Pick at least one event.")).toBeVisible();

  // A private address is refused.
  await form.getByLabel("Address").fill("https://127.0.0.1/hook");
  await form.getByLabel("Deal won").check();
  await form.getByRole("button", { name: "Add endpoint" }).click();
  await expect(form.getByText(/private or local network/)).toBeVisible();

  await form.getByLabel("Address").fill(`https://${host}/crm`);
  await form.getByLabel("Lead created").check();
  await form.getByRole("button", { name: "Add endpoint" }).click();
  const secret = page.getByTestId("new-webhook-secret");
  await expect(secret).toHaveText(/^whsec_/);
  const shown = (await secret.textContent())!.trim();
  const saved = await db.webhookEndpoint.findFirstOrThrow({ where: { url: { contains: host } } });
  expect(saved.secretEnc).not.toContain(shown);
  expect(saved.events.sort()).toEqual(["deal.won", "lead.created"]);
  await page.getByRole("button", { name: "I've stored it" }).click();
  await expect(secret).toBeHidden();

  const card = page.locator(`[data-webhook-endpoint="https://${host}/crm"]`);
  await expect(card).toContainText("Lead created, Deal won");
  await expect(card.locator("[data-webhook-log-empty]")).toBeVisible();
  await expectNoHorizontalScroll(page);

  // The test event is sent in the background; the address does not exist, so the log shows the
  // failed attempt and when it will try again.
  await card.getByRole("button", { name: "Send test event" }).click();
  const row = card.locator('[data-webhook-delivery="webhook.test"]');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row.locator("[data-delivery-error]")).toHaveText("The address could not be found", {
    timeout: 30_000,
  });
  await expect(row).toContainText("1 attempt");
  await expect(row).toContainText("next try");

  await card.getByRole("button", { name: "Switch off" }).click();
  await expect(card).toHaveAttribute("data-webhook-active", "false");
  await expect(card.getByRole("button", { name: "Send test event" })).toBeDisabled();

  await card.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText("No webhook endpoints yet")).toBeVisible();
  expect(await db.webhookDelivery.count({ where: { endpointId: saved.id } })).toBe(0);
});
