import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

// E1-06: log a call on a deal from its drawer; it shows on the deal and on the account timeline.
const db = new PrismaClient();
const TAG = `e2e-da-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accounts } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.contact.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

test("a call logged on a deal shows on the deal and on the account timeline", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  await db.contact.create({
    data: { accountId: account.id, firstName: "Ruth", lastName: "Phiri" },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 100_000_00,
      closeDate: new Date("2027-01-31"),
    },
  });

  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${opp.id}`);
  const drawer = page.getByRole("complementary", { name: `${prefix} Racks` });
  await expect(async () => {
    await drawer.getByRole("button", { name: "Log activity" }).click();
    await expect(drawer.getByRole("form", { name: "Log activity" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  const form = drawer.getByRole("form", { name: "Log activity" });

  await form.getByRole("button", { name: "Save activity" }).click();
  await expect(form.getByText("Say what happened, in a few words.")).toBeVisible();

  await form.getByRole("radio", { name: "Call" }).click();
  await form.getByLabel("What happened").fill(`${prefix} Agreed pricing`);
  await form.getByLabel("With (optional)").selectOption({ label: "Ruth Phiri" });
  await form.getByRole("button", { name: "Save activity" }).click();
  await expect(page.getByText("Call logged", { exact: true })).toBeVisible();
  await expect(drawer.getByText(`${prefix} Agreed pricing`)).toBeVisible();
  await expect(drawer.getByText("Call · Ruth Phiri", { exact: false })).toBeVisible();

  await page.goto(`/accounts?open=${account.id}&section=timeline`);
  const accountDrawer = page.getByRole("complementary", { name: `${prefix} Kafue Foods` });
  await expect(accountDrawer.getByText(`${prefix} Agreed pricing`)).toBeVisible();
});
