import { createHmac } from "node:crypto";

import { expect, test } from "@playwright/test";

import { e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E9-03 / TC-74: a signed inbound email becomes an EMAIL_IN event on the account timeline.
// CI loads .env.example, so the secret there is the one the server uses.
const SECRET = process.env.EMAIL_WEBHOOK_SECRET ?? "change-me";
// The webhook names its organisation in the address (ADR-005): the seeded demo one.
const URL_PATH = "/api/v1/webhooks/email/inbound?org=luangwa";
const TAG = `e2e-em-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;

test.afterAll(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("a bad signature is refused with 401", async ({ request }) => {
  const body = JSON.stringify({ from: "someone@example.com", subject: "Hi" });
  const res = await request.post(URL_PATH, {
    data: body,
    headers: { "content-type": "application/json", "x-signature": `sha256=${"0".repeat(64)}` },
  });
  expect(res.status()).toBe(401);
  const missing = await request.post(URL_PATH, {
    data: body,
    headers: { "content-type": "application/json" },
  });
  expect(missing.status()).toBe(401);
});

test("a signed email from a contact shows on the account timeline", async ({
  page,
  request,
}, info) => {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const sender = `${TAG}-${info.project.name}@kafue.example`.toLowerCase();
  const account = await db.account.create({
    data: { name: `${TAG} ${info.project.name} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.contact.create({
    data: { accountId: account.id, firstName: "Ruth", lastName: "Phiri", email: sender },
  });

  const subject = `${TAG} Re: DRaaS proposal`;
  const body = JSON.stringify({ from: `Ruth Phiri <${sender}>`, subject, text: "Thursday works." });
  const res = await request.post(URL_PATH, {
    data: body,
    headers: { "content-type": "application/json", "x-signature": sign(body) },
  });
  expect(res.status()).toBe(201);

  const stored = await db.account.findUniqueOrThrow({ where: { id: account.id } });
  expect(stored.engagementScore).toBe(3);

  await signIn(page);
  await page.goto(`/accounts?open=${account.id}&section=timeline`);
  await expect(page.getByText(subject).first()).toBeVisible();
});
