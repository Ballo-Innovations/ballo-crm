import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn, signInWait } from "./helpers";

// E3-02: add, edit and remove buying committee members on a deal from the opportunity drawer;
// the committee map shows roles as columns with stance, a blocker is visible (TC-31), and the
// coverage follows the scoring spec weights.
const db = new PrismaClient();
const TAG = `e2e-cm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Each worker has its own TAG and runs one test at a time: remove its data after every test,
// so specs that count accounts in parallel (accounts.spec.ts) see it as briefly as possible.
// Tier 3, so the deals never show in the ABM tab either.
test.afterEach(async () => {
  const accounts = await db.account.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = accounts.map((a) => a.id);
  const opps = await db.opportunity.findMany({
    where: { accountId: { in: ids } },
    select: { id: true },
  });
  const memberIds = (
    await db.committeeMember.findMany({
      where: { opportunityId: { in: opps.map((o) => o.id) } },
      select: { id: true },
    })
  ).map((m) => m.id);
  await db.committeeMember.deleteMany({ where: { id: { in: memberIds } } });
  await db.auditLog.deleteMany({
    where: { entity: "CommitteeMember", entityId: { in: memberIds } },
  });
  await db.opportunity.deleteMany({ where: { accountId: { in: ids } } });
  await db.account.deleteMany({ where: { id: { in: ids } } });
});

test.afterAll(async () => {
  await db.$disconnect();
});

test("adds, edits and removes committee members from the deal drawer", async ({ page }, info) => {
  const prefix = `${TAG}-${info.project.name}-${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", tier: "TIER3", ownerId: admin.id },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 1_000_000_00,
      stage: "NEGOTIATE",
      closeDate: new Date("2027-01-31"),
    },
  });
  const ruth = await db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Ruth",
      lastName: "Phiri",
      title: "CFO",
      stance: "SUPPORTER",
    },
  });
  await db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Peter",
      lastName: "Banda",
      title: "CTO",
      stance: "SKEPTIC",
    },
  });
  await db.committeeMember.create({
    data: { opportunityId: opp.id, contactId: ruth.id, role: "ECONOMIC_BUYER", engaged: true },
  });

  await signIn(page);
  await page.goto(`/pipeline?open=${opp.id}`);
  const map = page.getByTestId("committee-map");
  await expect(map.getByRole("region", { name: "Economic buyer column" })).toContainText(
    "Ruth Phiri",
  );
  await expect(page.getByTestId("committee-coverage")).toHaveText("Coverage 40%");

  // Add Peter as a champion: coverage 0.7, the spec's worked example.
  await expect(async () => {
    await page.getByRole("button", { name: "Add committee member" }).click();
    await expect(page.getByRole("form", { name: "Add committee member" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 20_000 });
  const add = page.getByRole("form", { name: "Add committee member" });
  await add.getByLabel("Contact").selectOption({ label: "Peter Banda" });
  await add.getByLabel("Role").selectOption("CHAMPION");
  await add.getByRole("button", { name: "Add member" }).click();
  await expect(map.getByRole("region", { name: "Champion column" })).toContainText("Peter Banda");
  await expect(map.getByRole("region", { name: "Champion column" })).toContainText("Skeptic");
  await expect(page.getByTestId("committee-coverage")).toHaveText("Coverage 70%");
  await expect(page.getByText("Missing: Technical buyer, Procurement")).toBeVisible();

  // Make Peter a blocker and engaged: a Blocker column appears.
  await page.getByRole("button", { name: "Edit Peter Banda" }).click();
  const edit = page.getByRole("form", { name: "Edit Peter Banda" });
  await edit.getByLabel("Role").selectOption("BLOCKER");
  await edit.getByLabel("Engaged").check();
  await edit.getByRole("button", { name: "Save member" }).click();
  const blocker = map.getByRole("region", { name: "Blocker column" });
  await expect(blocker).toContainText("Peter Banda");
  await expect(blocker).toContainText("Engaged");
  await expect(page.getByTestId("committee-coverage")).toHaveText("Coverage 40%");
  await expectNoHorizontalScroll(page);

  // Remove him again.
  await page.getByRole("button", { name: "Edit Peter Banda" }).click();
  await page
    .getByRole("form", { name: "Edit Peter Banda" })
    .getByRole("button", { name: "Remove from committee" })
    .click();
  await expect(map.getByText("Peter Banda")).toHaveCount(0);
  await expect(map.getByRole("region", { name: "Blocker column" })).toHaveCount(0);
});

test("a read-only role sees the map without edit controls", async ({ page }, info) => {
  const prefix = `${TAG}-ro-${info.project.name}-${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
  const account = await db.account.create({
    data: { name: `${prefix} Lusaka Mills`, sector: "RETAIL", tier: "TIER3", ownerId: admin.id },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Fibre`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 500_000_00,
      stage: "PROPOSE",
      closeDate: new Date("2027-01-31"),
    },
  });
  const c = await db.contact.create({
    data: { accountId: account.id, firstName: "Grace", lastName: "Mwale", title: "COO" },
  });
  await db.committeeMember.create({
    data: { opportunityId: opp.id, contactId: c.id, role: "CHAMPION", engaged: false },
  });

  await page.goto("/login");
  await page.getByLabel("Work email").fill("thandiwe@compass.zm");
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD ?? "Compass!2026");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: signInWait() });

  await page.goto(`/pipeline?open=${opp.id}`);
  const map = page.getByTestId("committee-map");
  await expect(map.getByRole("region", { name: "Champion column" })).toContainText("Grace Mwale");
  await expect(page.getByRole("button", { name: "Add committee member" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Grace Mwale" })).toHaveCount(0);
});
