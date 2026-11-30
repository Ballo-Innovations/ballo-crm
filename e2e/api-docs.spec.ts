import { PrismaClient } from "@prisma/client";
import { expect, request as playwrightRequest, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E8-04: /openapi.json is public, and Settings, API docs renders it in Swagger UI and runs a
// request with an API key.
const db = new PrismaClient();
const TAG = `e2e-docs-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const keys = (
    await db.apiKey.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((k) => k.id);
  await db.auditLog.deleteMany({ where: { entity: "ApiKey", entityId: { in: keys } } });
  await db.apiKey.deleteMany({ where: { id: { in: keys } } });
  await db.$disconnect();
});

test("/openapi.json is public and lists the API", async ({ baseURL }) => {
  const anon = await playwrightRequest.newContext({ baseURL });
  const res = await anon.get("/openapi.json");
  expect(res.status()).toBe(200);
  const doc = await res.json();
  expect(doc.openapi).toBe("3.1.0");
  expect(doc.paths["/accounts"].get).toBeTruthy();
  expect(doc.components.schemas.LeadInput.properties.company).toBeTruthy();
});

test("Swagger UI renders the document and runs a request with an API key", async ({
  page,
}, info) => {
  test.slow();
  await signIn(page);
  const made = await page.request.post("/api/v1/admin/api-keys", {
    data: { name: `${TAG}-${info.project.name}${info.retry}` },
  });
  expect(made.status()).toBe(201);
  const key: string = (await made.json()).data.key;

  await page.goto("/settings?tab=api");
  const ui = page.getByTestId("swagger-ui");
  await expect(ui.getByText("BalloCRM API")).toBeVisible({ timeout: 30_000 });
  await expectNoHorizontalScroll(page);

  await ui
    .getByRole("button", { name: /Authorize/ })
    .first()
    .click();
  await page.locator(".auth-container input").first().fill(key);
  await page.locator(".auth-btn-wrapper").getByRole("button", { name: "Authorize" }).click();
  await page.getByRole("button", { name: "Close" }).first().click();

  const op = ui.locator("#operations-Accounts-getAccounts");
  await op.locator(".opblock-summary").click();
  await op.getByRole("button", { name: "Try it out" }).click();
  const sent = page.waitForRequest((r) => r.url().includes("/api/v1/accounts"));
  await op.getByRole("button", { name: "Execute" }).click();
  expect((await sent).headers()["authorization"]).toBe(`Bearer ${key}`);
  await expect(op.locator(".live-responses-table .response-col_status").first()).toHaveText("200");
});
