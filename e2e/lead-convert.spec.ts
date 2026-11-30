import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

// E1-02: convert a qualified lead to a new account and a deal; the deal appears in Qualify.
const db = new PrismaClient();
const TAG = `e2e-cv-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.contact.deleteMany({ where: { accountId: { in: accounts } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

test("converts a lead to a new account and a Qualify deal", async ({ page }, info) => {
  const company = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry} Kafue Valley Foods`;
  const lead = await db.lead.create({
    data: {
      company,
      contactName: "Ruth Phiri",
      email: "ruth@kafue.example",
      sector: "RETAIL",
      status: "QUALIFIED",
    },
  });

  await signIn(page);
  await page.goto(`/leads?open=${lead.id}`);
  const drawer = page.getByRole("complementary", { name: company });
  await expect(async () => {
    await drawer.getByRole("button", { name: "Convert to opportunity" }).click();
    await expect(drawer.getByRole("form", { name: "Convert lead" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  const form = drawer.getByRole("form", { name: "Convert lead" });
  await expect(form.getByRole("radio", { name: `New account: ${company}` })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await form.getByRole("button", { name: "Convert" }).click();
  await expect(form.getByText("Enter the annual value in kwacha, like 250,000.")).toBeVisible();
  await form.getByLabel("Annual value (K)").fill("250,000");
  await form.getByLabel("Expected close").fill("2027-03-31");
  await form.getByRole("button", { name: "Convert" }).click();

  await expect(
    page.getByText("Lead converted. The deal is in Qualify.", { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/pipeline\?open=/, { timeout: 15_000 });
  await expect(page.getByRole("complementary", { name: company })).toBeVisible();
  await expect
    .poll(async () => (await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status)
    .toBe("CONVERTED");
  const saved = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
  const opp = await db.opportunity.findUniqueOrThrow({
    where: { id: saved.convertedOpportunityId! },
  });
  expect(opp.stage).toBe("QUALIFY");
});
