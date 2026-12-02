import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { e2eUser, expectNoHorizontalScroll } from "./helpers";

// E4-06: the Focus List ranks open deals by weighted value x urgency and shows the top 5 to a
// rep (their own) and the top 10 to a manager, with an urgency chip and a one-line reason.
const db = new PrismaClient();
const TAG = `e2e-fl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY = 86_400_000;
// Mid-morning UTC today, so "closes in N days" does not depend on the hour the test runs.
const TODAY = new Date(`${new Date().toISOString().slice(0, 10)}T10:00:00Z`);
// Bigger than any other weighted value in the database, and inside a 32-bit column.
const HUGE = 900_000_000;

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

/** A user of their own, with the seeded admin's password, so nobody else's deals are theirs. */
async function makeUser(prefix: string, role: "REP" | "MANAGER") {
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  return db.user.create({
    data: {
      email: `${prefix}@test.local`.toLowerCase(),
      name: `${prefix} ${role === "REP" ? "Rep" : "Manager"}`,
      password: admin.password,
      role,
      teamId: role === "REP" ? prefix : null,
    },
  });
}

async function makeDeals(prefix: string, ownerId: string, count: number) {
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId },
  });
  const deal = (
    name: string,
    weightedValue: number,
    over: { closeIn?: number; quietFor?: number } = {},
  ) =>
    db.opportunity.create({
      data: {
        accountId: account.id,
        ownerId,
        name: `${prefix} ${name}`,
        amount: weightedValue,
        weightedValue,
        stage: "NEGOTIATE",
        grade: "GOLD",
        score: 60,
        closeDate: new Date(TODAY.getTime() + (over.closeIn ?? 90) * DAY),
        // Quiet days count whole days back from now, not from TODAY: before 10:00 UTC the
        // TODAY anchor is still ahead, and the app (rightly) shows one day fewer. The extra
        // hour keeps the count whole for the length of the test.
        lastActivityAt: new Date(Date.now() - (over.quietFor ?? 1) * DAY - 60 * 60 * 1000),
        explanation: { nextBestActions: ["Add a technical stakeholder"] },
      },
    });
  // Priority: Closing 900 x 1.5 = 1350, Rescue 950 x 1.2 = 1140, Calm 1000.
  const closing = await deal("Closing", HUGE * 0.9, { closeIn: 10 });
  await deal("Rescue", HUGE * 0.95, { quietFor: 20 });
  await deal("Calm", HUGE);
  for (let n = 1; n <= count - 3; n++) await deal(`Small ${n}`, HUGE / 10 + n);
  return { account, closing };
}

async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 15_000 });
}

test("a rep sees their own top 5, ranked by weighted value x urgency, with chips and reasons", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "rep");
  const rep = await makeUser(prefix, "REP");
  const { closing } = await makeDeals(prefix, rep.id, 7); // seven open deals: only five show
  await signInAs(page, rep.email);

  // From Pipeline, the Focus List is one click away.
  await page.goto("/pipeline");
  await page.getByRole("link", { name: "Focus List" }).click();
  await expect(page).toHaveURL(/\/pipeline\/focus$/, { timeout: 15_000 });
  await expect(page.getByRole("heading", { level: 1, name: "Focus List" })).toBeVisible();
  await expect(page.getByText(/Your top 5 open deals to work today/)).toBeVisible();

  const rows = page.getByTestId("focus-row");
  await expect(rows).toHaveCount(5);
  // The urgent smaller deals outrank the bigger calm one.
  await expect(rows.nth(0)).toContainText(`${prefix} Closing`);
  await expect(rows.nth(1)).toContainText(`${prefix} Rescue`);
  await expect(rows.nth(2)).toContainText(`${prefix} Calm`);
  await expect(rows.nth(3)).toContainText(`${prefix} Small 4`);
  await expect(rows.nth(4)).toContainText(`${prefix} Small 3`);

  // Rank, account, grade, weighted value, urgency chip and the one-line reason.
  const first = rows.nth(0);
  await expect(first.getByLabel("Rank 1")).toBeVisible();
  await expect(first).toContainText(`${prefix} Kafue Foods`);
  await expect(first).toContainText("Gold · 60");
  await expect(first).toContainText("K8.1M");
  await expect(first.getByTestId("urgency-chip")).toHaveText("Closes in 10 days");
  await expect(first.getByTestId("focus-reason")).toHaveText(
    "Closes in 10 days. Next: add a technical stakeholder.",
  );
  // E5-04: with no BRUTUS_API_KEY the template shows on every row, with no error (TC-43).
  for (const reason of await rows.getByTestId("focus-reason").all()) {
    await expect(reason).toHaveAttribute("data-source", "template");
    await expect(reason).not.toBeEmpty();
  }
  await expect(rows.nth(1).getByTestId("urgency-chip")).toHaveText("Quiet 20 days");
  await expect(rows.nth(2).getByTestId("urgency-chip")).toHaveCount(0);
  await expectNoHorizontalScroll(page);

  // Open goes to the deal's drawer on Pipeline.
  await first.getByRole("link", { name: `Open ${prefix} Closing` }).click();
  await expect(page).toHaveURL(new RegExp(`/pipeline\\?open=${closing.id}`));
  await expect(page.getByRole("dialog", { name: `${prefix} Closing` })).toBeVisible();
});

test("a manager sees the top 10 across owners, with each deal's owner", async ({ page }, info) => {
  const prefix = prefixFor(info, "mgr");
  const rep = await makeUser(`${prefix}-r`, "REP");
  const manager = await makeUser(prefix, "MANAGER");
  await makeDeals(prefix, rep.id, 3);
  await signInAs(page, manager.email);
  await page.goto("/pipeline/focus");
  await expect(page.getByText(/The team's top 10 open deals to work today/)).toBeVisible();

  const rows = page.getByTestId("focus-row");
  expect(await rows.count()).toBeLessThanOrEqual(10);
  // Other tests add deals of the same size, so check the order of this test's own three.
  const mine = rows.filter({ hasText: prefix });
  await expect(mine).toHaveCount(3);
  await expect(mine.nth(0)).toContainText(`${prefix} Closing`);
  await expect(mine.nth(1)).toContainText(`${prefix} Rescue`);
  await expect(mine.nth(2)).toContainText(`${prefix} Calm`);
  await expect(mine.nth(0)).toContainText(rep.name);
  await expectNoHorizontalScroll(page);
});

test("a rep with no open deals sees the empty state", async ({ page }, info) => {
  const prefix = prefixFor(info, "none");
  const rep = await makeUser(prefix, "REP");
  await signInAs(page, rep.email);
  await page.goto("/pipeline/focus");
  await expect(page.getByRole("heading", { name: "Nothing to focus on yet" })).toBeVisible();
  await page.getByRole("link", { name: "Go to Pipeline" }).click();
  await expect(page).toHaveURL(/\/pipeline$/);
});
