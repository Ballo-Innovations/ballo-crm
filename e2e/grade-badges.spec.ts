import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E4-04: the grade badge shows on kanban cards, the opportunity list and Account 360; the grade
// filter combines with owner and sector (TC-13); the badge updates without a page reload after
// a recompute.
const db = new PrismaClient();
const TAG = `e2e-gb-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  const deals = (
    await db.opportunity.findMany({ where: { accountId: { in: accounts } }, select: { id: true } })
  ).map((o) => o.id);
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accounts } } });
  await db.committeeMember.deleteMany({ where: { opportunityId: { in: deals } } });
  await db.auditLog.deleteMany({ where: { entityId: { in: deals } } });
  await db.opportunity.deleteMany({ where: { id: { in: deals } } });
  await db.contact.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

/**
 * Two accounts in different sectors. "Racks" (Retail) has a full, engaged committee, engagement
 * 100 and budget confirmed, so its score is the stage's starting points (times 0.7 if its size
 * is unusual for the sector, which depends on the other deals in the database). "Fibre"
 * (Energy) is a plain Bronze deal in Qualify.
 */
async function seed(prefix: string, racksStage: "PROPOSE" | "DISCOVER" = "PROPOSE") {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const retail = await db.account.create({
    data: {
      name: `${prefix} Kafue Foods`,
      sector: "RETAIL",
      lifecycle: "ACTIVE",
      ownerId: admin.id,
    },
  });
  const energy = await db.account.create({
    data: {
      name: `${prefix} Grid Power`,
      sector: "ENERGY",
      lifecycle: "ACTIVE",
      ownerId: admin.id,
    },
  });
  const roles = ["ECONOMIC_BUYER", "CHAMPION", "TECHNICAL_BUYER", "PROCUREMENT"] as const;
  const contacts = await Promise.all(
    roles.map((r, i) =>
      db.contact.create({
        data: { accountId: retail.id, firstName: `C${i}`, lastName: `${prefix}`, title: r },
      }),
    ),
  );
  const racks = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: retail.id,
      ownerId: admin.id,
      amount: 800_000_00,
      stage: racksStage,
      budgetConfirmed: true,
      closeDate: new Date(Date.now() + 40 * 86_400_000),
      score: racksStage === "PROPOSE" ? 50 : 25,
      grade: racksStage === "PROPOSE" ? "SILVER" : "BRONZE",
      committee: {
        create: contacts.map((c, i) => ({ contactId: c.id, role: roles[i]!, engaged: true })),
      },
    },
  });
  const fibre = await db.opportunity.create({
    data: {
      name: `${prefix} Fibre`,
      accountId: energy.id,
      ownerId: admin.id,
      amount: 300_000_00,
      stage: "QUALIFY",
      closeDate: new Date(Date.now() + 60 * 86_400_000),
      score: 4,
      grade: "BRONZE",
    },
  });
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
  await db.engagementEvent.createMany({
    data: [1, 2, 3, 4].map((d) => ({
      accountId: retail.id,
      type: "DC_TOUR" as const,
      title: `${prefix} tour ${d}`,
      occurredAt: daysAgo(d),
    })),
  });
  return { admin, retail, energy, racks, fibre };
}

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;
const card = (page: Page, prefix: string, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${prefix} ${name},`) });

test("kanban cards and the opportunity list both show the grade badge", async ({ page }, info) => {
  const prefix = prefixFor(info, "a");
  await seed(prefix);
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}`);
  await expect(card(page, prefix, "Racks")).toContainText("Silver · 50");
  await expect(card(page, prefix, "Fibre")).toContainText("Bronze · 4");

  // Board | List: the list shows the same deals, each with its badge, and is in the URL.
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page).toHaveURL(/view=list/);
  const list = page.getByTestId("deal-list");
  const racks = list.getByTestId("deal-row").filter({ hasText: `${prefix} Racks` });
  await expect(racks).toContainText("Silver · 50");
  await expect(racks).toContainText("Propose");
  await expect(racks).toContainText("K800K");
  await expect(list.getByTestId("deal-row").filter({ hasText: `${prefix} Fibre` })).toContainText(
    "Bronze · 4",
  );
  await expectNoHorizontalScroll(page);

  // A row opens the same drawer.
  await racks.getByRole("button", { name: `${prefix} Racks` }).click();
  await expect(page.getByRole("complementary", { name: `${prefix} Racks` })).toBeVisible();

  // The view survives a reload.
  await page.reload();
  await expect(page.getByRole("radio", { name: "List" })).toBeChecked();
  await expect(page.getByTestId("deal-list")).toBeVisible();
});

test("the grade filter combines with owner and sector (TC-13)", async ({ page }, info) => {
  const prefix = prefixFor(info, "b");
  const { admin } = await seed(prefix);
  await signIn(page);
  const q = encodeURIComponent(prefix);
  const rows = page.getByTestId("deal-row");

  await page.goto(`/pipeline?view=list&q=${q}`);
  await expect(rows).toHaveCount(2);

  // Grade alone, then grade + sector, then grade + sector + owner: each narrows, none widens.
  await page.goto(`/pipeline?view=list&q=${q}&grade=SILVER`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`${prefix} Racks`);

  await page.goto(`/pipeline?view=list&q=${q}&grade=SILVER&sector=RETAIL&owner=${admin.id}`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`${prefix} Racks`);

  // The Silver deal is in Retail, so Silver + Energy matches nothing.
  await page.goto(`/pipeline?view=list&q=${q}&grade=SILVER&sector=ENERGY`);
  await expect(page.getByRole("heading", { name: "No deals match" })).toBeVisible();

  // Both grades + one sector: only that sector's deal.
  await page.goto(`/pipeline?view=list&q=${q}&grade=SILVER,BRONZE&sector=ENERGY`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`${prefix} Fibre`);
});

test("the badge updates without a page reload after a recompute", async ({ page }, info) => {
  const prefix = prefixFor(info, "c");
  await seed(prefix, "DISCOVER");
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}`);
  const racks = card(page, prefix, "Racks");
  await expect(racks).toContainText("Bronze · 25");
  // A marker on window survives only if the page is never reloaded or navigated away.
  await page.evaluate(() => ((window as unknown as { stay: boolean }).stay = true));

  // Moving the deal to Propose recomputes it. Discover can never be above 25 (Bronze); Propose
  // with every other factor at 1.0 is 50, or 35 if the size is unusual for the sector: Silver
  // either way.
  await racks.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("region", { name: "Propose", exact: true })).toContainText(
    `${prefix} Racks`,
  );
  await expect(racks).toContainText(/Silver · (50|35)/);
  await expect(racks).not.toContainText("Bronze");
  expect(await page.evaluate(() => (window as unknown as { stay?: boolean }).stay)).toBe(true);
});

test("Account 360 lists the account's open deals with their grade badges", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "d");
  const { retail, racks } = await seed(prefix);
  await signIn(page);
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${retail.id}`);
  const drawer = page.getByRole("complementary", { name: `${prefix} Kafue Foods` });
  const deals = drawer.getByRole("region", { name: "Open deals" });
  const row = deals.getByRole("link", { name: new RegExp(`${prefix} Racks`) });
  await expect(row).toContainText("Silver · 50");
  await expect(row).toContainText("Propose");
  await expectNoHorizontalScroll(page);

  // The deal is one click away.
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/pipeline\\?open=${racks.id}`));
  await expect(page.getByRole("complementary", { name: `${prefix} Racks` })).toBeVisible();
});
