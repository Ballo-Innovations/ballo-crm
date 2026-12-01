import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E4-03: the deal drawer's Score tab explains the score: every factor with its impact sign,
// where the points went, the grade scale, next best actions and the score history. UX flow 2:
// drawer -> Score -> "Add a technical stakeholder" -> add the member -> the score updates.
const db = new PrismaClient();
const TAG = `e2e-sx-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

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

/** The spec's worked example: Negotiate, economic buyer + champion, engagement 60, budget. */
async function seed(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: {
      name: `${prefix} Zambezi Bank`,
      sector: "EDUCATION_HEALTH",
      lifecycle: "ACTIVE",
      ownerId: admin.id,
    },
  });
  const contact = (firstName: string, title: string) =>
    db.contact.create({
      data: { accountId: account.id, firstName, lastName: "Banda", title },
    });
  const [ruth, peter] = await Promise.all([contact("Ruth", "CFO"), contact("Peter", "CIO")]);
  await contact("Tina", "Head of IT");
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} DRaaS`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 1_200_000_00,
      stage: "NEGOTIATE",
      budgetConfirmed: true,
      closeDate: new Date(Date.now() + 45 * 86_400_000),
      lastActivityAt: new Date(Date.now() - 2 * 86_400_000),
      committee: {
        create: [
          { contactId: ruth.id, role: "ECONOMIC_BUYER", engaged: true },
          { contactId: peter.id, role: "CHAMPION", engaged: true },
        ],
      },
    },
  });
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
  await db.engagementEvent.createMany({
    data: [
      { accountId: account.id, type: "DC_TOUR", title: `${prefix} tour`, occurredAt: daysAgo(20) },
      { accountId: account.id, type: "DEMO", title: `${prefix} demo`, occurredAt: daysAgo(12) },
      ...[5, 6, 7, 8, 9].map((d) => ({
        accountId: account.id,
        type: "EMAIL_IN" as const,
        title: `${prefix} reply`,
        occurredAt: daysAgo(d),
      })),
    ],
  });
  return { account, opp };
}

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;

async function openScoreTab(page: Page, oppId: string, prefix: string) {
  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${oppId}`);
  await expect(page.getByRole("heading", { level: 2, name: `${prefix} DRaaS` })).toBeVisible();
  await page.getByRole("tab", { name: "Score" }).click();
  await expect(page.getByRole("tab", { name: "Score" })).toHaveAttribute("aria-selected", "true");
}

test("the Score tab explains the score: every factor with its sign, waterfall, grade and actions", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "a");
  const { opp } = await seed(prefix);
  await openScoreTab(page, opp.id, prefix);
  await expect(page).toHaveURL(/tab=score/);

  // The spec's worked example: 58, Gold.
  const panel = page.getByRole("tabpanel", { name: "Score" });
  await expect(panel.getByTestId("score-value")).toHaveText("58");
  await expect(panel.getByTestId("score-grade")).toHaveText("Gold");
  await expect(panel.getByTestId("score-reason")).toHaveText(
    "It is in Negotiate, which starts it at 75. It loses most on committee coverage 70% (no Technical buyer, Procurement) and 1 other factor.",
  );

  // Every factor is listed with its impact sign.
  const factors: [string, string, string][] = [
    ["stage", "Helps:", "Stage: Negotiate"],
    ["committee", "Holds it back:", "Committee coverage 70% (no Technical buyer, Procurement)"],
    ["engagement", "Helps:", "Engagement 60/100 (DC tour, demo, 5 email replies)"],
    ["recency", "Helps:", "Last activity 2 days ago"],
    ["size", "Helps:", "Deal size fits the sector"],
    ["health", "Helps:", "Account health: Active"],
    ["competitor", "Helps:", "No competitor"],
    ["budget", "Helps:", "Budget confirmed"],
  ];
  for (const [key, sign, label] of factors) {
    const row = panel.getByTestId(`factor-${key}`);
    await expect(row).toContainText(sign);
    await expect(row).toContainText(label);
  }
  await expect(panel.getByTestId("factor-committee")).toContainText("×0.88");

  // Where the points went, as text for screen readers, and the grade scale.
  await expect(
    panel.getByText("Stage 75, committee minus 9, engagement minus 8, score 58"),
  ).toBeAttached();
  await expect(panel.getByTestId("grade-note")).toHaveText("17 points to Platinum");

  // Next best actions with the points each would add, and the history sparkline.
  const actions = panel.getByRole("region", { name: "Next best actions" });
  await expect(actions.getByRole("button", { name: /Add a technical stakeholder/ })).toContainText(
    "+5",
  );
  await expect(panel.getByTestId("score-sparkline")).toHaveAttribute("data-points", "1");
  await expectNoHorizontalScroll(page);

  // The tab survives a reload because it is in the URL.
  await page.reload();
  await expect(page.getByRole("tab", { name: "Score" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("score-value")).toHaveText("58");
});

test("a next best action leads to the committee form, and adding the member raises the score", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "b");
  const { opp } = await seed(prefix);
  await openScoreTab(page, opp.id, prefix);
  await expect(page.getByTestId("score-value")).toHaveText("58");

  await page.getByRole("button", { name: /Add a technical stakeholder/ }).click();
  await expect(page.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("heading", { name: "Buying committee" })).toBeInViewport();

  await expect(async () => {
    await page.getByRole("button", { name: "Add committee member" }).click();
    await expect(page.getByRole("form", { name: "Add committee member" })).toBeVisible({
      timeout: 2000,
    });
  }).toPass();
  const add = page.getByRole("form", { name: "Add committee member" });
  await add.getByLabel("Contact").selectOption({ label: "Tina Banda" });
  await add.getByLabel("Role").selectOption("TECHNICAL_BUYER");
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(page.getByTestId("committee-coverage")).toHaveText("Coverage 90%");

  // TC-21: the score rises and the factor updates; TC-24: the history has two points.
  await page.getByRole("tab", { name: "Score" }).click();
  const panel = page.getByRole("tabpanel", { name: "Score" });
  await expect(panel.getByTestId("score-value")).toHaveText("63");
  await expect(panel.getByTestId("factor-committee")).toContainText(
    "Committee coverage 90% (no Procurement)",
  );
  await expect(panel.getByTestId("factor-committee")).toContainText("×0.96");
  await expect(panel.getByTestId("score-sparkline")).toHaveAttribute("data-points", "2");
  await expect(page.getByRole("button", { name: /Add a technical stakeholder/ })).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});
