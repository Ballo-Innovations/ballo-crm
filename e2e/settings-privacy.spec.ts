import { readFile } from "node:fs/promises";

import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { signIn, signInWait } from "./helpers";

// E8-05: Settings, Data protection. Consent, export (TC-71) and erase (TC-72) on a test account.
const db = new PrismaClient();
const TAG = `e2e-dp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.auditLog.deleteMany({ where: { entityId: { in: accounts } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.contact.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

test("consent, export and erase for one account", async ({ page }, info) => {
  test.slow();
  const name = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry} Kafue Foods`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({ data: { name, sector: "RETAIL", ownerId: admin.id } });
  await db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Ruth",
      lastName: "Phiri",
      email: "ruth@kafue.example",
    },
  });
  await db.opportunity.create({
    data: {
      name: `${name} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31"),
    },
  });

  await signIn(page);
  await page.goto("/settings?tab=privacy");
  await expect(page.getByRole("heading", { name: "Data protection policy" })).toBeVisible();
  await page.getByLabel("Account", { exact: true }).selectOption({ label: name });

  const consent = page.getByRole("switch", { name: "Marketing consent" });
  await expect(consent).toHaveAttribute("aria-checked", "false");
  await consent.click();
  await expect(page.getByText("Consent recorded", { exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await db.account.findUniqueOrThrow({ where: { id: account.id } })).consentMarketing,
    )
    .toBe(true);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as JSON" }).click();
  const file = await (await download).path();
  const bundle = JSON.parse(await readFile(file, "utf8"));
  expect(bundle.account.name).toBe(name);
  expect(bundle.contacts.map((c: { email: string }) => c.email)).toEqual(["ruth@kafue.example"]);
  expect(bundle.opportunities).toHaveLength(1);
  expect(bundle.contracts).toEqual([]);

  await page.getByRole("button", { name: "Erase personal data" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Erase" })).toBeDisabled();
  await dialog.getByLabel("Type the account name to confirm").fill(name);
  await dialog.getByRole("button", { name: "Erase" }).click();
  await expect(page.getByText("1 contacts erased", { exact: true })).toBeVisible();
  const contact = await db.contact.findFirstOrThrow({ where: { accountId: account.id } });
  expect(contact).toMatchObject({ firstName: "Erased", lastName: "", email: null });
  expect(await db.opportunity.count({ where: { accountId: account.id } })).toBe(1);

  // The flag also shows, and switches, on the account itself.
  await page.goto(`/accounts?open=${account.id}`);
  await expect(page.getByRole("switch", { name: "Marketing consent" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("a sales rep cannot export (ADMIN only)", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Work email").fill("bwalya@compass.zm");
  await page.getByLabel("Password").fill("Compass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
  const account = await db.account.findFirstOrThrow();
  expect((await page.request.post(`/api/v1/admin/data/export/${account.id}`)).status()).toBe(403);
});
