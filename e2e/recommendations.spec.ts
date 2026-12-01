import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E5-03: Account 360 shows the account's recommendations with probability and reasons (TC-40),
// the narrative falls back to the template with no AI key (TC-43), and "Create opportunity"
// opens a prefilled deal (TC-42).
const db = new PrismaClient();
const TAG = `e2e-rc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  const deals = (
    await db.opportunity.findMany({ where: { accountId: { in: accounts } }, select: { id: true } })
  ).map((o) => o.id);
  await db.auditLog.deleteMany({ where: { entityId: { in: [...deals, ...accounts] } } });
  await db.opportunity.deleteMany({ where: { id: { in: deals } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;

/** Retail, one site, colocation only: rule 1 recommends DRaaS at 55%. */
async function seed(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: {
      name: `${prefix} Kafue Foods`,
      sector: "RETAIL",
      lifecycle: "ACTIVE",
      ownerId: admin.id,
    },
  });
  await db.subscription.create({
    data: {
      accountId: account.id,
      productCode: "COLO",
      annualValue: 150_000_00,
      startDate: new Date("2026-01-01T00:00:00Z"),
    },
  });
  return account;
}

test("Account 360 recommends DRaaS with its probability, reasons and template narrative", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "a");
  const account = await seed(prefix);
  await signIn(page);
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${account.id}`);
  const drawer = page.getByRole("complementary", { name: `${prefix} Kafue Foods` });
  const section = drawer.getByRole("region", { name: "Recommended next" });
  const card = section
    .getByTestId("recommendation-card")
    .filter({ hasText: "Disaster Recovery as a Service" });
  await expect(card.getByTestId("recommendation-probability")).toHaveText("55%");
  await expect(card).toContainText("K200K a year at list price");
  await expect(card).toContainText("Colocation customers without disaster recovery");
  // No BRUTUS_API_KEY in tests: the template shows, and nothing errors (TC-43).
  await expect(card.getByTestId("recommendation-narrative")).toHaveText(
    "Recommend Disaster Recovery as a Service (55%): Colocation customers without disaster recovery.",
  );
  expect(await section.getByTestId("recommendation-card").count()).toBeLessThanOrEqual(3);
  await expectNoHorizontalScroll(page);

  // Regenerate with no key keeps the template and says so.
  await section.getByRole("button", { name: "Regenerate" }).click();
  await expect(page.getByText("Recommendations refreshed (template text)")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card.getByTestId("recommendation-narrative")).toHaveText(
    "Recommend Disaster Recovery as a Service (55%): Colocation customers without disaster recovery.",
  );
});

test("Create opportunity opens a prefilled deal and saves it (TC-42)", async ({ page }, info) => {
  const prefix = prefixFor(info, "b");
  const account = await seed(prefix);
  await signIn(page);
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${account.id}`);
  await page
    .getByRole("link", { name: "Create opportunity for Disaster Recovery as a Service" })
    .click();
  await expect(page).toHaveURL(/\/pipeline\?open=new/, { timeout: 15_000 });

  const form = page.getByRole("complementary", { name: "New opportunity" });
  await expect(form.getByTestId("prefill-note")).toBeVisible();
  await expect(form.getByLabel("Account")).toHaveValue(account.id);
  await expect(form.getByLabel("Deal name")).toHaveValue(
    `${prefix} Kafue Foods - Disaster Recovery as a Service`,
  );
  await expect(form.getByLabel("Annual value (K)")).toHaveValue("200,000");
  await expect(form.getByLabel("Products (optional, comma separated)")).toHaveValue("DRAAS");

  await form.getByLabel("Expected close").fill("2027-06-30");
  await form.getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByText("Deal added")).toBeVisible({ timeout: 20_000 });

  await expect
    .poll(async () =>
      db.opportunity.findFirst({
        where: { accountId: account.id },
        select: { amount: true, productCodes: true, stage: true, name: true },
      }),
    )
    .toEqual({
      amount: 200_000_00,
      productCodes: ["DRAAS"],
      stage: "QUALIFY",
      name: `${prefix} Kafue Foods - Disaster Recovery as a Service`,
    });
});
