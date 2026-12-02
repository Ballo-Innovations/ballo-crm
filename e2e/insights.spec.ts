import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";

// E5-06: the insights feed lists what the rules found, filters by severity, links to the
// records, and a dismissed insight stays dismissed after a reload (TC-44).
const db = new PrismaClient();
const TAG = `e2e-in-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  await db.insight.deleteMany({ where: { title: { startsWith: TAG } } });
  await db.$disconnect();
});

const prefixFor = (
  info: { project: { name: string }; repeatEachIndex: number; retry: number },
  k: string,
) => `${TAG}-${info.project.name}-${k}${info.repeatEachIndex}${info.retry}`;

/** Three insights of this test's own, one per severity, so other tests cannot disturb them. */
async function seed(prefix: string) {
  const mk = (type: string, severity: "WARNING" | "OPPORTUNITY" | "INFO", title: string) =>
    db.insight.create({
      data: {
        type,
        severity,
        title: `${prefix} ${title}`,
        body: "Each has dropped a grade.",
        linkHref: `/pipeline?view=list&q=${prefix}`,
      },
    });
  return {
    warning: await mk("STALE_DEALS", "WARNING", "2 open deals have had no activity"),
    opportunity: await mk("SECTOR_WHITESPACE", "OPPORTUNITY", "Banking has whitespace"),
    info: await mk("SECTOR_PIPELINE", "INFO", "Mining holds the pipeline"),
  };
}

test("the feed lists insights with severity, filters them, and links to the records", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "a");
  await seed(prefix);
  await signIn(page);
  await page.goto("/intelligence");
  await expect(page.getByRole("heading", { level: 1, name: "Intelligence" })).toBeVisible();

  const mine = page.getByTestId("insight").filter({ hasText: prefix });
  await expect(mine).toHaveCount(3);
  await expect(mine.filter({ hasText: "Warning" })).toContainText(
    "2 open deals have had no activity",
  );
  await expect(mine.filter({ hasText: "Opportunity" })).toContainText("Banking has whitespace");
  await expectNoHorizontalScroll(page);

  // Filter by severity: the choice is in the URL and only that severity shows.
  await page.getByRole("link", { name: /^Warnings/ }).click();
  await expect(page).toHaveURL(/severity=warning/, { timeout: 15_000 });
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText("2 open deals have had no activity");
  await page.getByRole("link", { name: /^All/ }).click();
  await expect(mine).toHaveCount(3);

  // An insight links to the records behind it.
  await mine.filter({ hasText: "2 open deals" }).getByRole("link", { name: "View" }).click();
  await expect(page).toHaveURL(/\/pipeline\?view=list/, { timeout: 15_000 });
});

test("dismiss hides an insight and it stays hidden after a reload (TC-44)", async ({
  page,
}, info) => {
  const prefix = prefixFor(info, "b");
  const { warning } = await seed(prefix);
  await signIn(page);
  await page.goto("/intelligence");
  const mine = page.getByTestId("insight").filter({ hasText: prefix });
  await expect(mine).toHaveCount(3);

  await page
    .getByRole("button", { name: `Dismiss: ${prefix} 2 open deals have had no activity` })
    .click();
  await expect(mine).toHaveCount(2);
  await expect
    .poll(async () => (await db.insight.findUniqueOrThrow({ where: { id: warning.id } })).dismissed)
    .toBe(true);

  await page.reload();
  await expect(page.getByTestId("insight").filter({ hasText: prefix })).toHaveCount(2);
  await expect(page.getByText(`${prefix} 2 open deals have had no activity`)).toHaveCount(0);
});

test("the feed is generated from the data on first load, with no error", async ({ page }) => {
  await signIn(page);
  await page.goto("/intelligence");
  // Whatever the database holds, the page shows insights or says there is nothing to flag.
  await expect(
    page
      .getByTestId("insight")
      .first()
      .or(page.getByRole("heading", { name: "Nothing to flag" })),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Couldn't load the insights" })).toHaveCount(0);
});
