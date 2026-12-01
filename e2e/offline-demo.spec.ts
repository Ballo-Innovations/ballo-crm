import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

// E10-02: with Brutus unreachable (this suite runs with no BRUTUS_API_KEY) the screens the demo
// script shows AI text on still show text, and nothing errors (TC-43, TC-83): the
// recommendations on Account 360, the Focus List and the insights feed.
const db = new PrismaClient();
const TAG = `e2e-off-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.$disconnect();
});

test("recommendations, the Focus List and insights all show text with Brutus unreachable", async ({
  page,
}, info) => {
  const prefix = `${TAG}-${info.project.name}-${info.repeatEachIndex}${info.retry}`;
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
      startDate: new Date("2025-01-01T00:00:00Z"),
    },
  });
  await db.opportunity.create({
    data: {
      accountId: account.id,
      ownerId: admin.id,
      name: `${prefix} Racks`,
      amount: 2_000_000_000,
      weightedValue: 2_000_000_000, // the biggest there is, so it is on the manager's Focus List
      stage: "NEGOTIATE",
      grade: "GOLD",
      score: 60,
      closeDate: new Date(Date.now() + 10 * 86_400_000),
      explanation: { nextBestActions: ["Add a technical stakeholder"] },
    },
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);

  // Account 360: the recommendation has its sentence.
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${account.id}`);
  const narrative = page
    .getByTestId("recommendation-card")
    .filter({ hasText: "Disaster Recovery as a Service" })
    .getByTestId("recommendation-narrative");
  await expect(narrative).toHaveText(/^Recommend Disaster Recovery as a Service \(\d+%\): .+\.$/);

  // Focus List: every row has its one line.
  await page.goto("/pipeline/focus");
  const row = page.getByTestId("focus-row").filter({ hasText: `${prefix} Racks` });
  await expect(row.getByTestId("focus-reason")).toHaveText(
    /^Closes in \d+ days\. Next: add a technical stakeholder\.$/,
  );
  for (const reason of await page.getByTestId("focus-reason").all()) {
    await expect(reason).not.toBeEmpty();
  }

  // Insights: the feed, or its empty state, and never the error state.
  await page.goto("/intelligence");
  await expect(
    page
      .getByTestId("insight")
      .first()
      .or(page.getByRole("heading", { name: "Nothing to flag" })),
  ).toBeVisible();
  for (const title of [
    "Couldn't load the insights",
    "Couldn't load the Focus List",
    "Something went wrong",
  ]) {
    await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
