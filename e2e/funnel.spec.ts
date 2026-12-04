import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E17-02: the Sales dashboard's funnel for a date range: the figures for a range, a figure
// opening the deals behind it, and the empty state for a range with nothing in it.
const TAG = `E2EFUN${Date.now().toString(36)}`.toUpperCase();
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

test.afterAll(async () => {
  await db.opportunity.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

test("reads a date range, opens the deals behind a figure, and shows an empty range", async ({
  page,
}, info) => {
  test.slow();
  // Two deals opened in a month nothing else is opened in (each project its own month): one won
  // through every stage, one lost on price at Discover.
  const month = info.project.name === "desktop" ? "2032-01" : "2032-02";
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} Co`, sector: "RETAIL", ownerId: owner.id },
  });
  const day = (d: number) => new Date(`${month}-${String(d).padStart(2, "0")}T09:00:00Z`);
  const deals = [
    {
      name: "Won",
      stage: "CLOSED_WON",
      path: ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE", "CLOSED_WON"],
    },
    { name: "Lost", stage: "CLOSED_LOST", path: ["QUALIFY", "DISCOVER", "CLOSED_LOST"] },
  ] as const;
  for (const d of deals) {
    await db.opportunity.create({
      data: {
        name: `${TAG} ${suffix(info)} ${d.name}`,
        accountId: account.id,
        ownerId: owner.id,
        amount: 100_000_00,
        stage: d.stage,
        lostReason: d.stage === "CLOSED_LOST" ? "Price" : null,
        closeDate: day(28),
        createdAt: day(2),
        stageChanges: {
          create: d.path.map((toStage, i) => ({
            fromStage: i ? d.path[i - 1]! : null,
            toStage,
            at: day(2 + i * 3),
          })),
        },
      },
    });
  }

  await signIn(page);
  await page.goto("/dashboard/sales");
  const funnel = page.locator("[data-funnel]");
  await expect(funnel.getByRole("heading", { name: "Funnel by date range" })).toBeVisible();
  await funnel.getByLabel("From").fill(`${month}-01`);
  await funnel.getByLabel("To").fill(`${month}-28`);
  await funnel.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(new RegExp(`ffrom=${month}-01`));

  const won = funnel.locator('[data-funnel-figure="deal-to-won"]');
  await expect(won).toContainText("50%");
  await expect(won).toContainText("1 of 2 deals, 1 lost");
  await expect(funnel.locator('[data-conversion="PROPOSE"]')).toContainText("1");
  await expect(funnel.locator('[data-lost-reason="Price"]')).toContainText("1");

  // The figure opens the deals behind it.
  await funnel.locator('[data-conversion="DISCOVER"] a').click();
  const records = funnel.locator("[data-funnel-records]");
  await expect(records).toHaveAttribute("data-funnel-records", "reach:DISCOVER");
  await expect(records.locator("[data-funnel-record]")).toHaveCount(2);
  await expect(records).toContainText(`${TAG} ${suffix(info)} Won`);
  await records.getByRole("link", { name: "Close list" }).click();
  await expect(funnel.locator("[data-funnel-records]")).toHaveCount(0);

  // The table view shows the same steps.
  await funnel.getByText("View as table").click();
  await expect(funnel.locator("[data-funnel-table] tbody tr")).toHaveCount(5);
  await expectNoHorizontalScroll(page);

  // A range with nothing in it says so.
  await page.goto("/dashboard/sales?ffrom=2019-01-01&fto=2019-01-31#funnel-h");
  await expect(page.locator("[data-funnel-empty]")).toContainText("No deals were opened");
});
