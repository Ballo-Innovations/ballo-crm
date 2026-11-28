import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

// E2-05: the Account 360 Timeline tab - every engagement event, newest first, grouped by
// week then month, filterable by type. Seed v0 has no events, so this spec adds its own
// (on SolarZed) and removes them afterwards.
const db = new PrismaClient();
const TAG = `e2e-tl-${Date.now().toString(36)}`;
let accountId = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const account = await db.account.findFirstOrThrow({ where: { name: "SolarZed" } });
  accountId = account.id;
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
  await db.engagementEvent.createMany({
    data: [
      { accountId, type: "DC_TOUR", title: `${TAG} Data-centre tour`, occurredAt: hoursAgo(2) },
      { accountId, type: "NOTE", title: `${TAG} Asked about DRaaS`, occurredAt: hoursAgo(1) },
      { accountId, type: "MEETING", title: `${TAG} Budget meeting`, occurredAt: hoursAgo(60 * 24) },
    ],
  });
});

test.afterAll(async () => {
  await db.engagementEvent.deleteMany({ where: { title: { startsWith: TAG } } });
  await db.$disconnect();
});

test("the Timeline tab lists events newest first and filters by type", async ({ page }) => {
  await signIn(page);
  await page.goto(`/accounts?open=${accountId}&section=timeline`);
  const drawer = page.getByRole("complementary", { name: "SolarZed" });
  const titles = () =>
    drawer.getByRole("listitem").filter({ hasText: TAG }).getByRole("heading").allTextContents();

  await expect
    .poll(titles)
    .toEqual([`${TAG} Asked about DRaaS`, `${TAG} Data-centre tour`, `${TAG} Budget meeting`]);
  await expect(drawer.getByText("This week")).toBeVisible();
  const tour = drawer.getByRole("listitem").filter({ hasText: `${TAG} Data-centre tour` });
  await expect(tour.getByText("+25")).toBeVisible();

  await drawer.getByRole("button", { name: /^Meeting/ }).click();
  await expect(page).toHaveURL(/types=MEETING/);
  await expect.poll(titles).toEqual([`${TAG} Budget meeting`]);

  await drawer.getByRole("button", { name: "All types" }).click();
  await expect.poll(titles).toHaveLength(3);
});
