import { expect, request as playwrightRequest, test } from "@playwright/test";

import { signIn } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E8-03: make an API key in Settings, call /api/v1 with it as its owner (TC-04), revoke it.
const TAG = `e2e-ak-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const keys = (
    await db.apiKey.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((k) => k.id);
  await db.auditLog.deleteMany({ where: { entity: "ApiKey", entityId: { in: keys } } });
  await db.apiKey.deleteMany({ where: { id: { in: keys } } });
  await db.$disconnect();
});

test("a key made in Settings works with Bearer as its owner, and stops working once revoked (TC-04)", async ({
  page,
  baseURL,
}, info) => {
  test.slow();
  const name = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry} ERP sync`;
  const rep = await db.user.findUniqueOrThrow({ where: { email: "bwalya@compass.zm" } });
  const { teamId: team } = await db.membership.findFirstOrThrow({
    where: { organisationId: DEMO_ORG_ID, userId: rep.id },
  });

  await signIn(page);
  await page.goto("/settings?tab=keys");
  await expect(async () => {
    await page.getByRole("button", { name: "New key" }).click();
    await expect(page.getByRole("form", { name: "New API key" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const form = page.getByRole("form", { name: "New API key" });
  await form.getByRole("button", { name: "Make key" }).click();
  await expect(form.getByText('Name the key, like "ERP sync".')).toBeVisible();
  await form.getByLabel("Key name").fill(name);
  await form.getByLabel("Acts as").selectOption({ value: rep.id });
  await form.getByRole("button", { name: "Make key" }).click();

  const shown = page.getByTestId("new-api-key");
  await expect(shown).toHaveText(/^bcrm_/);
  const key = (await shown.textContent())!.trim();
  const saved = await db.apiKey.findFirstOrThrow({ where: { name } });
  expect(saved.hash).not.toBe(key);

  // A request with no cookie at all, only the key.
  const api = await playwrightRequest.newContext({ baseURL });
  const asKey = { headers: { Authorization: `Bearer ${key}` } };
  const ok = await api.get("/api/v1/accounts?pageSize=100", asKey);
  expect(ok.status()).toBe(200);
  const viaKey = (await ok.json()).data.map((a: { id: string }) => a.id).sort();
  const mine = (
    await db.account.findMany({
      where: {
        organisationId: DEMO_ORG_ID,
        owner: { memberships: { some: { organisationId: DEMO_ORG_ID, teamId: team } } },
      },
      select: { id: true },
    })
  )
    .map((a) => a.id)
    .sort();
  expect(viaKey).toEqual(mine);
  expect((await api.get("/api/v1/admin/users", asKey)).status()).toBe(403);
  await expect
    .poll(async () => (await db.apiKey.findUniqueOrThrow({ where: { id: saved.id } })).lastUsed)
    .not.toBeNull();

  expect(
    (
      await api.get("/api/v1/accounts", { headers: { Authorization: "Bearer bcrm_unknown" } })
    ).status(),
  ).toBe(401);

  await page.getByRole("button", { name: "I've stored it" }).click();
  await expect(shown).toHaveCount(0);
  await page
    .getByRole("listitem")
    .filter({ hasText: name })
    .getByRole("button", { name: "Revoke" })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("Key revoked", { exact: true })).toBeVisible();
  expect((await api.get("/api/v1/accounts", asKey)).status()).toBe(401);
  await api.dispose();
});
