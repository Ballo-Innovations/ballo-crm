import { createHmac } from "node:crypto";

import bcrypt from "bcryptjs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signInWait, waitForHydration } from "./helpers";
import { db } from "./db";

// E13-05: Settings, Integrations lists the lead webhooks. An admin makes a source's own secret
// (shown once), signed calls with it are accepted and others refused, "Send test webhook" goes
// through the real receiver, and a Meta account is connected (mock OAuth) and disconnected.
const RUN = `e2e-lw-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "Webhook!2026";

test.afterAll(async () => {
  await db.organisation.deleteMany({ where: { name: { startsWith: RUN } } });
  await db.user.deleteMany({ where: { email: { startsWith: RUN } } });
  await db.$disconnect();
});

async function newOrgAdmin(project: string) {
  const id = `${RUN}-${project}`.toLowerCase();
  const org = await db.organisation.create({
    data: {
      name: `${id} Kabwe Telecom`,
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
      name: "Mutale Zulu",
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

async function callEvents(request: APIRequestContext, slug: string, secret: string | null) {
  const body = JSON.stringify({ event: "registration", id: RUN });
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret)
    headers["x-signature"] = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const res = await request.post(`/api/v1/webhooks/leads/events?org=${slug}`, {
    data: body,
    headers,
  });
  return res.status();
}

test("an admin sets up a lead webhook, sends a test and connects a channel", async ({
  page,
  request,
}, info) => {
  test.setTimeout(180_000);
  const { slug, email } = await newOrgAdmin(`${info.project.name}${info.retry}`);

  // Not set up: every call is 503 until the organisation has a secret.
  expect(await callEvents(request, slug, "anything")).toBe(503);

  await signInAs(page, email);
  await page.goto("/settings?tab=integrations");
  await expect(page.getByRole("heading", { name: "Lead webhooks" })).toBeVisible();
  const row = page.getByTestId("lead-webhook-row").filter({ hasText: "Events" }).first();
  await expect(row.getByText("Not set up")).toBeVisible();
  await expect(row.getByText(`/api/v1/webhooks/leads/events?org=${slug}`)).toBeVisible();
  await expect(row.getByRole("button", { name: "Send test webhook" })).toBeDisabled();
  await expectNoHorizontalScroll(page);

  const make = row.getByRole("button", { name: "Make secret" });
  await waitForHydration(make);
  await make.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Make secret" }).click();
  const shown = page.getByTestId("new-lead-secret");
  await expect(shown).toHaveText(/^lsec_/);
  const secret = (await shown.textContent())!.trim();
  await expect(row.getByText("Coming soon")).toBeVisible();

  expect(await callEvents(request, slug, secret)).toBe(202);
  expect(await callEvents(request, slug, "wrong")).toBe(401);
  expect(await callEvents(request, slug, null)).toBe(401);

  await row.getByRole("button", { name: "Send test webhook" }).click();
  await expect(page.getByText(/not built yet/).first()).toBeVisible();
  // The calls are on the integration log.
  await expect(
    page.getByTestId("integration-log-row").filter({ hasText: "LEAD_WEBHOOK" }).first(),
  ).toBeVisible();

  // Connect Meta through the mock OAuth, then disconnect one account.
  const meta = page.getByTestId("channel-provider-row").filter({ hasText: "Meta" });
  await meta.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText(/accounts? connected/).first()).toBeVisible();
  const accounts = page.getByTestId("channel-connection-row");
  await expect(accounts).toHaveCount(3);
  await accounts.first().getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(accounts).toHaveCount(2);
  await expectNoHorizontalScroll(page);
});
