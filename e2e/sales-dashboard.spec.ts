import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll, signIn, signInWait } from "./helpers";
import { DEMO_ORG_ID, db } from "./db";

// E6-05: the sales dashboard shows pipeline by stage, the funnel, stale deals, the grade
// distribution and the leaderboard; its stage totals equal the kanban column totals; a rep
// sees their own team's data.
const TAG = `e2e-sa-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY = 86_400_000;

test.afterAll(async () => {
  const users = (
    await db.user.findMany({ where: { email: { startsWith: TAG } }, select: { id: true } })
  ).map((u) => u.id);
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
});

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;

/** A rep in a team of their own, so the page and the kanban show exactly these deals. */
async function seed(prefix: string) {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const rep = await db.user.create({
    data: {
      email: `${prefix}@test.local`.toLowerCase(),
      name: `${prefix} Rep`,
      password: admin.password,
      lastOrganisationId: DEMO_ORG_ID,
      memberships: { create: { organisationId: DEMO_ORG_ID, role: "REP", teamId: prefix } },
    },
  });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
  });
  const deal = (
    name: string,
    stage: "QUALIFY" | "PROPOSE" | "NEGOTIATE" | "CLOSED_WON" | "CLOSED_LOST",
    amount: number,
    grade: "BRONZE" | "SILVER" | "GOLD",
    quietDays = 1,
  ) =>
    db.opportunity.create({
      data: {
        accountId: account.id,
        ownerId: rep.id,
        name: `${prefix} ${name}`,
        stage,
        amount,
        grade,
        score: 40,
        weightedValue: Math.round(amount / 4),
        closeDate: new Date(Date.now() + 40 * DAY),
        lastActivityAt: new Date(Date.now() - quietDays * DAY),
      },
    });
  await deal("Fibre", "QUALIFY", 200_000_00, "BRONZE");
  await deal("Racks", "QUALIFY", 300_000_00, "BRONZE", 21);
  await deal("Cloud", "PROPOSE", 400_000_00, "SILVER");
  await deal("DRaaS", "NEGOTIATE", 800_000_00, "GOLD");
  await deal("Voice", "CLOSED_WON", 100_000_00, "GOLD");
  await deal("Backup", "CLOSED_LOST", 60_000_00, "BRONZE");
  return rep;
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });
}

test("stage totals equal the kanban column totals, and every section shows", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "a");
  const rep = await seed(prefix);
  await signInAs(page, rep.email);

  // What the kanban says for each column.
  await page.goto("/pipeline");
  const kanban: Record<string, { count: string; totals: string }> = {};
  for (const stage of ["Qualify", "Discover", "Propose", "Negotiate"]) {
    const column = page.getByRole("region", { name: stage, exact: true });
    kanban[stage] = {
      count: (await column.getByTestId("column-count").innerText()).trim(),
      totals: (await column.getByTestId("column-totals").innerText()).trim(),
    };
  }
  expect(kanban.Qualify).toEqual({ count: "2", totals: "K500K · w K125K" });

  // The sales dashboard says the same, number for number.
  await page.goto("/dashboard/sales");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("Your team's deals.")).toBeVisible();
  const table = page.getByRole("list", { name: "Pipeline by stage" });
  for (const stage of ["Qualify", "Discover", "Propose", "Negotiate"]) {
    const row = table.getByTestId("stage-row").filter({ hasText: stage });
    const total = (await row.getByTestId("stage-total").innerText()).trim();
    const weighted = (await row.getByTestId("stage-weighted").innerText()).trim();
    expect((await row.getByTestId("stage-count").innerText()).trim()).toBe(kanban[stage]!.count);
    expect(`${total} · w ${weighted}`).toBe(kanban[stage]!.totals);
  }

  // Funnel: all six deals entered Qualify; one was won.
  const steps = page.getByRole("list", { name: "Conversion funnel" }).getByTestId("funnel-step");
  await expect(steps).toHaveCount(5);
  await expect(steps.nth(0)).toContainText("Qualify");
  await expect(steps.nth(0)).toContainText("6");
  await expect(steps.nth(4)).toContainText("Closed won");
  await expect(steps.nth(4)).toContainText("1");

  // Stale: the deal untouched for 21 days, and only that one.
  const stale = page.getByRole("region", { name: "Stale deals" }).getByTestId("stale-deal");
  await expect(stale).toHaveCount(1);
  await expect(stale).toContainText(`${prefix} Racks`);
  await expect(stale).toContainText("21 days quiet");

  // Grade distribution of the four open deals, and the leaderboard with this rep.
  const grades = page.getByRole("list", { name: "Grade distribution" }).getByTestId("grade-row");
  await expect(grades.filter({ hasText: "Bronze" })).toContainText("2");
  await expect(grades.filter({ hasText: "Gold" })).toContainText("1");
  const leaders = page.getByRole("list", { name: "Rep leaderboard" }).getByTestId("leader-row");
  await expect(leaders).toHaveCount(1);
  await expect(leaders).toContainText(`${prefix} Rep`);
  await expect(leaders).toContainText("K100K");
  await expect(leaders).toContainText("50%");
  // Sales A: the Brutus card names the quiet deal, and the KPI strip counts it.
  await expect(page.getByTestId("briefing")).toContainText("One deal has gone quiet");
  await expect(page.getByTestId("briefing")).toContainText(`${prefix} Racks`);
  await expect(page.getByTestId("kpi-stale")).toContainText("1");
  await expectNoHorizontalScroll(page);

  // A rep has no executive tab; a stale deal opens on Pipeline.
  await expect(page.getByRole("navigation", { name: "Dashboards" }).getByRole("link")).toHaveCount(
    1,
  );
  await stale.click();
  await expect(page).toHaveURL(/\/pipeline\?open=/, { timeout: 15_000 });
});

test("a manager sees every team and can switch between the two dashboards", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard");
  await page
    .getByRole("navigation", { name: "Dashboards" })
    .getByRole("link", { name: "Sales" })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/sales$/, { timeout: 15_000 });
  await expect(page.getByText("Every team's deals.")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Pipeline by stage" }).getByTestId("stage-row"),
  ).toHaveCount(4);
  await page
    .getByRole("navigation", { name: "Dashboards" })
    .getByRole("link", { name: "Executive" })
    .click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
});
