import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { formatZMWCompact } from "../src/lib/money";

import { db, withRole } from "./db";

// E1-05: the opportunity drawer opens from a board card, in place, with the deal's summary,
// committee and activity, and changes it without leaving the page.
const TAG = `e2e-od-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const ids = (
    await db.opportunity.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((o) => o.id);
  await db.engagementEvent.deleteMany({ where: { title: { startsWith: TAG } } });
  await db.committeeMember.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.auditLog.deleteMany({ where: { entity: "Opportunity", entityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.contact.deleteMany({ where: { lastName: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

async function seed(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 1_000_000_00,
      weightedValue: 100_000_00,
      closeDate: new Date("2027-01-31"),
    },
  });
  const contact = await db.contact.create({
    data: { accountId: account.id, firstName: "Ruth", lastName: `${TAG}Phiri`, title: "CFO" },
  });
  await db.committeeMember.create({
    data: { opportunityId: opp.id, contactId: contact.id, role: "ECONOMIC_BUYER", engaged: true },
  });
  await db.engagementEvent.create({
    data: {
      accountId: account.id,
      opportunityId: opp.id,
      type: "DEMO",
      title: `${TAG} Colocation demo`,
      occurredAt: new Date(Date.now() - 60_000),
    },
  });
  return { account, opp };
}

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;
const card = (page: Page, prefix: string, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${prefix} ${name},`) });
const column = (page: Page, stage: string) =>
  page.getByRole("region", { name: stage, exact: true });

async function openBoard(page: Page, prefix: string) {
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}`);
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
}

test("a card opens the drawer in place, with summary, committee and activity", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "a");
  const { opp } = await seed(prefix);
  await openBoard(page, prefix);
  // A marker on window survives only if the page is never reloaded or navigated away.
  await page.evaluate(() => ((window as unknown as { stay: boolean }).stay = true));

  await expect(async () => {
    await card(page, prefix, "Racks").click();
    await expect(page).toHaveURL(new RegExp(`open=${opp.id}`), { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const drawer = page.getByRole("dialog", { name: `${prefix} Racks` });
  await expect(drawer.getByText(`${prefix} Kafue Foods`)).toBeVisible();
  await expect(drawer.getByTestId("deal-amount")).toHaveText("K1,000,000");
  await expect(drawer.getByText("Ruth " + `${TAG}Phiri`)).toBeVisible();
  await expect(drawer.getByText("Economic buyer")).toBeVisible();
  await expect(drawer.getByText("Missing: Champion, Technical buyer, Procurement")).toBeVisible();
  await expect(drawer.getByText(`${TAG} Colocation demo`)).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { stay?: boolean }).stay)).toBe(true);
  await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
  await expectNoHorizontalScroll(page);

  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/open=/);
});

test("the drawer changes the stage and edits the deal", async ({ page }, info) => {
  const prefix = prefixFor(info, "b");
  const { opp } = await seed(prefix);
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${opp.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Racks` });

  await expect(async () => {
    await drawer.getByRole("radio", { name: "Propose" }).click();
    await expect(page.getByText("Moved to Propose", { exact: true })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  await expect(card(page, prefix, "Racks")).toBeAttached();
  await expect(column(page, "Propose").getByTestId("column-count")).toHaveText("1");

  await drawer.getByRole("button", { name: "Edit deal" }).click();
  await drawer.getByLabel("Annual value (K)").fill("2,000,000");
  await drawer.getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByText("Deal saved", { exact: true })).toBeVisible();
  await expect(drawer.getByTestId("deal-amount")).toHaveText("K2,000,000");
  // The column adds up the deals' scored weighted values (scoring spec), which the save rescored.
  await expect(async () => {
    const saved = await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } });
    await expect(column(page, "Propose").getByTestId("column-totals")).toHaveText(
      `K2M · w ${formatZMWCompact(saved.weightedValue)}`,
      { timeout: 2_000 },
    );
  }).toPass({ timeout: 30_000 });
  await expect
    .poll(async () => (await db.opportunity.findUniqueOrThrow({ where: { id: opp.id } })).amount)
    .toBe(2_000_000_00);
});

test("Add opportunity at the foot of a column creates a deal in that stage", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "c");
  await seed(prefix);
  await openBoard(page, prefix);

  const drawer = page.getByRole("dialog", { name: "New opportunity" });
  await expect(async () => {
    await column(page, "Discover").getByRole("button", { name: "Add opportunity" }).click();
    await expect(drawer.getByText("Starts in Discover.")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page).toHaveURL(/open=new&stage=DISCOVER/);
  await drawer.getByRole("button", { name: "Save deal" }).click();
  await expect(drawer.getByText("Enter a name for the deal.")).toBeVisible();

  await drawer.getByLabel("Account").selectOption({ label: `${prefix} Kafue Foods` });
  await drawer.getByLabel("Deal name").fill(`${prefix} Fibre`);
  await drawer.getByLabel("Annual value (K)").fill("500,000");
  await drawer.getByLabel("Expected close").fill("2027-03-31");
  await drawer.getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByText("Deal added", { exact: true })).toBeVisible();
  await expect(
    column(page, "Discover").getByRole("button", { name: new RegExp(`^${prefix} Fibre,`) }),
  ).toBeAttached();
  await expect
    .poll(
      async () => (await db.opportunity.findFirst({ where: { name: `${prefix} Fibre` } }))?.stage,
    )
    .toBe("DISCOVER");
});
