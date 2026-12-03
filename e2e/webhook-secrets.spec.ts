import { createHmac } from "node:crypto";

import bcrypt from "bcryptjs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signInWait, waitForHydration } from "./helpers";
import { db } from "./db";

// E12-19: an admin makes the organisation's own inbound email webhook secret in Settings,
// Integrations; it is shown once, verifies that organisation's calls, and the shared server
// secret stops verifying them. Rotating keeps the old secret working for the overlap.
// Each run uses an organisation of its own, so the seeded demo keeps the shared secret that
// email-webhook.spec.ts signs with.
const RUN = `e2e-ws-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "Webhook!2026";
// CI loads .env.example, so the shared secret there is the one the server uses.
const SHARED = process.env.EMAIL_WEBHOOK_SECRET ?? "change-me";

test.afterAll(async () => {
  // The organisation's rows (secrets, audit, integration log) go with it.
  await db.organisation.deleteMany({ where: { name: { startsWith: RUN } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

async function newOrgAdmin(project: string) {
  const id = `${RUN}-${project}`.toLowerCase();
  const org = await db.organisation.create({
    data: {
      name: `${id} Kafue Telecom`,
      slug: id,
      status: "ACTIVE",
      plan: "ENTERPRISE",
      onboardedAt: new Date(),
    },
  });
  const email = `${id}@test.local`;
  await db.user.create({
    data: {
      email,
      name: "Mwila Banda",
      password: await bcrypt.hash(PASSWORD, 10),
      lastOrganisationId: org.id,
      memberships: { create: { organisationId: org.id, role: "ADMIN" } },
    },
  });
  return { slug: org.slug, email };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

/** A signed call to the email webhook. `{}` is a valid signature on an invalid body: 400. */
async function callEmailWebhook(request: APIRequestContext, slug: string, secret: string) {
  const body = "{}";
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const res = await request.post(`/api/v1/webhooks/email/inbound?org=${slug}`, {
    data: body,
    headers: { "content-type": "application/json", "x-signature": signature },
  });
  return res.status();
}

test("an admin makes and rotates the organisation's own webhook secret", async ({
  page,
  request,
}, info) => {
  // One flow with three server round-trips, a reload and seven signed calls: on a busy shared
  // host it can pass 90 seconds.
  test.setTimeout(180_000);
  const { slug, email } = await newOrgAdmin(`${info.project.name}${info.retry}`);

  // Before: the shared server secret still verifies this organisation's calls.
  expect(await callEmailWebhook(request, slug, SHARED)).toBe(400);

  await signInAs(page, email);
  await page.goto("/settings?tab=integrations");
  await expect(page.getByRole("heading", { name: "Webhook secrets" })).toBeVisible();
  const row = page.getByTestId("webhook-secret-row").filter({ hasText: "Inbound email" });
  await expect(row.getByText("Shared server secret")).toBeVisible();
  await expect(row.getByText(`/api/v1/webhooks/email/inbound?org=${slug}`)).toBeVisible();
  await expectNoHorizontalScroll(page);

  // Make it: confirm, then it is shown once.
  const make = row.getByRole("button", { name: "Make secret" });
  await waitForHydration(make);
  await make.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("the shared server secret stops working at once");
  await dialog.getByRole("button", { name: "Make secret" }).click();
  const shown = page.getByTestId("new-webhook-secret");
  await expect(shown).toHaveText(/^whsec_/);
  const first = (await shown.textContent())!.trim();
  await expect(row.getByText("Own secret")).toBeVisible();
  await expectNoHorizontalScroll(page);

  expect(await callEmailWebhook(request, slug, first)).toBe(400);
  expect(await callEmailWebhook(request, slug, SHARED)).toBe(401);

  // Stored, it is gone from the page.
  await page.getByRole("button", { name: "I've stored it" }).click();
  await expect(shown).toBeHidden();
  await page.reload();
  await expect(page.getByText(first)).toHaveCount(0);

  // Rotate, keeping the old one for the overlap.
  await row.getByRole("button", { name: "Rotate secret" }).click();
  await expect(dialog.getByRole("checkbox")).toBeChecked();
  await dialog.getByRole("button", { name: "Rotate" }).click();
  await expect(shown).toHaveText(/^whsec_/);
  const second = (await shown.textContent())!.trim();
  expect(second).not.toBe(first);
  await expect(row.getByText(/The previous secret still works until/)).toBeVisible();
  expect(await callEmailWebhook(request, slug, first)).toBe(400);
  expect(await callEmailWebhook(request, slug, second)).toBe(400);

  // Rotate again because it leaked: the replaced secret stops at once.
  await row.getByRole("button", { name: "Rotate secret" }).click();
  await dialog.getByRole("checkbox").click();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("button", { name: "Rotate" }).click();
  await expect(shown).not.toHaveText(second);
  const third = (await shown.textContent())!.trim();
  expect(await callEmailWebhook(request, slug, second)).toBe(401);
  expect(await callEmailWebhook(request, slug, third)).toBe(400);
  await expectNoHorizontalScroll(page);
});
