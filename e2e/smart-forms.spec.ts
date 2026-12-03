import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db, withRole } from "./db";

// E5-10 to E5-14: smart forms on the new-deal and new-lead forms. Brutus's crm-extract is not
// scripted in e2e (the fake answers 503), so Fill with Brutus runs on the rules here; the
// Brutus path is covered by src/modules/assist/assist.int.test.ts.
const TAG = `e2e-sf-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const ids = (
    await db.opportunity.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((o) => o.id);
  await db.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

const prefixFor = (project: string, n: string) => `${TAG}-${project.replace(/\W/g, "")}-${n}`;

/** An account with three deals (100k, 200k, 300k) and an open one called "<prefix> Cloud". */
async function seedAccount(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const account = await db.account.create({
    data: { name: `${prefix} Kasama Grain`, sector: "RETAIL", ownerId: admin.id },
  });
  for (const [name, kwacha] of [
    ["Cloud", 100_000],
    ["Fibre", 200_000],
    ["Voice", 300_000],
  ] as const) {
    await db.opportunity.create({
      data: {
        name: `${prefix} ${name}`,
        accountId: account.id,
        ownerId: admin.id,
        stage: "QUALIFY",
        amount: kwacha * 100,
        closeDate: new Date(Date.now() + 40 * 86_400_000),
      },
    });
  }
  return account;
}

test("the new-deal form fills itself in, suggests, warns and still saves", async ({
  page,
}, info) => {
  test.slow();
  const prefix = prefixFor(info.project.name, "d");
  const account = await seedAccount(prefix);
  await signIn(page);
  await page.goto("/pipeline?open=new");
  const drawer = page.getByRole("dialog", { name: "New opportunity" });
  await expect(drawer.getByRole("button", { name: "Fill with Brutus" })).toBeVisible();

  // E5-10: picking the account fills an empty close date and says why.
  await drawer.getByLabel("Account").selectOption({ label: account.name });
  await expect(drawer.getByLabel("Expected close")).not.toHaveValue("");
  await expect(drawer.getByText(/^Today plus/)).toBeVisible();

  // E5-11: the typical value of the account's deals, one tap.
  const chip = drawer.getByRole("button", { name: "Use the typical value, K200,000" });
  await expect(chip).toBeVisible({ timeout: 15_000 });
  await chip.click();
  await expect(drawer.getByLabel("Annual value (K)")).toHaveValue("200000");

  // E5-12: Fill with Brutus from notes, then Undo.
  await drawer.getByRole("button", { name: "Fill with Brutus" }).click();
  await drawer
    .getByLabel("Fill with Brutus")
    .fill(`${account.name} want more, about K250k, closing end of March`);
  await drawer.getByRole("button", { name: "Fill", exact: true }).click();
  const note = drawer.getByTestId("filled-note");
  await expect(note).toContainText("Annual value and Expected close");
  await expect(drawer.getByLabel("Annual value (K)")).toHaveValue("250000");
  await expect(drawer.getByLabel("Expected close")).toHaveValue(/-03-31$/);
  await note.getByRole("button", { name: "Undo" }).click();
  await expect(drawer.getByLabel("Annual value (K)")).toHaveValue("200000");
  await expect(note).toBeHidden();

  // E5-14: a duplicate name and an account with no contacts are noted, not blocking.
  await drawer.getByLabel("Deal name").fill(`${prefix} cloud`);
  const checks = drawer.getByTestId("form-checks");
  await expect(checks).toContainText(`already has an open deal "${prefix} Cloud"`);
  await expect(checks).toContainText("no contacts yet");
  await expect(checks.getByRole("link", { name: "Open it" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await drawer.getByLabel("Deal name").fill(`${prefix} Cloud phase two`);
  await drawer.getByLabel("Products (optional, comma separated)").fill("CLOUD");
  await expect(checks).not.toContainText("already has an open deal");
  await drawer.getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByText("Deal added", { exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await db.opportunity.findFirst({ where: { name: `${prefix} Cloud phase two` } }))?.amount,
    )
    .toBe(200_000_00);
});

test("Edit in form opens the new-deal form with Brutus's values", async ({ page }, info) => {
  const prefix = prefixFor(info.project.name, "e");
  const account = await seedAccount(prefix);
  const fill = Buffer.from(
    JSON.stringify({ accountId: account.id, name: `${prefix} Proposed`, amount: "75000" }),
  ).toString("base64url");
  await signIn(page);
  await page.goto(`/pipeline?open=new&fill=${fill}`);
  const drawer = page.getByRole("dialog", { name: "New opportunity" });
  await expect(drawer.getByLabel("Deal name")).toHaveValue(`${prefix} Proposed`);
  await expect(drawer.getByLabel("Account")).toHaveValue(account.id);
  await expect(drawer.getByLabel("Annual value (K)")).toHaveValue("75000");
  await expect(drawer.getByTestId("filled-note")).toContainText("Filled from Brutus's suggestion");
  // Nothing was saved by opening it.
  expect(await db.opportunity.count({ where: { name: `${prefix} Proposed` } })).toBe(0);
});

test("the new-lead form fills from a signature and spots a duplicate", async ({ page }, info) => {
  test.slow();
  const prefix = prefixFor(info.project.name, "l");
  await db.lead.create({
    data: { company: `${prefix} Lusaka Logistics Limited`, contactName: "Chanda Phiri" },
  });
  await signIn(page);
  await page.goto("/leads?open=new");
  const drawer = page.getByRole("dialog", { name: "New lead" });

  await drawer.getByRole("button", { name: "Fill with Brutus" }).click();
  await drawer
    .getByLabel("Fill with Brutus")
    .fill(`Mwila Banda\nHead of IT\n${prefix} Copperbelt Water Ltd\nmwila@cbw.example\n+260 977 123 456`);
  await drawer.getByRole("button", { name: "Fill", exact: true }).click();
  await expect(drawer.getByLabel("Company")).toHaveValue(`${prefix} Copperbelt Water Ltd`);
  await expect(drawer.getByLabel("Contact name")).toHaveValue("Mwila Banda");
  await expect(drawer.getByLabel("Email (optional)")).toHaveValue("mwila@cbw.example");
  await expect(drawer.getByTestId("filled-note")).toContainText("Filled from your text:");

  await drawer.getByLabel("Company").fill(`${prefix} lusaka logistics`);
  const checks = drawer.getByTestId("form-checks");
  await expect(checks).toContainText(`${prefix} Lusaka Logistics Limited is already here`);
  await expectNoHorizontalScroll(page);

  // An empty paste is refused without a request.
  await drawer.getByRole("button", { name: "Fill with Brutus" }).click();
  await drawer.getByRole("button", { name: "Fill", exact: true }).click();
  await expect(page.getByText("Paste some text to fill from.")).toBeVisible();
});
