import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db, withRole } from "./db";

// E14-08: park a lead that is not ready until a date, see it only in the nurture view, and
// have it come back by hand or on its date with a task for its owner.
const TAG = `e2e-nu-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const leads = (
    await db.lead.findMany({ where: { company: { startsWith: TAG } }, select: { id: true } })
  ).map((l) => l.id);
  await db.notification.deleteMany({
    where: { href: { in: leads.map((id) => `/leads?open=${id}`) } },
  });
  await db.task.deleteMany({ where: { leadId: { in: leads } } });
  await db.auditLog.deleteMany({ where: { entity: "Lead", entityId: { in: leads } } });
  await db.lead.deleteMany({ where: { id: { in: leads } } });
  await db.$disconnect();
});

async function seedLead(prefix: string, over: Record<string, unknown> = {}) {
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const lead = await db.lead.create({
    data: {
      company: `${prefix} Lumwana Stores`,
      contactName: "Mutale Bwalya",
      ownerId: admin.id,
      ...over,
    },
  });
  return { admin, lead };
}

const inDays = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

test("a lead is parked with a date and a reason, leaves the list, and is brought back", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const { lead } = await seedLead(prefix);
  const q = encodeURIComponent(prefix);

  await signIn(page);
  await page.goto(`/leads?q=${q}&open=${lead.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Lumwana Stores` });
  await expect(async () => {
    await drawer.getByRole("button", { name: "Not ready yet? Nurture" }).click();
    await expect(drawer.getByRole("form", { name: "Nurture lead" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  const form = drawer.getByRole("form", { name: "Nurture lead" });
  await expect(form.getByLabel("Come back on")).not.toHaveValue("");

  // No date: the field says what is wrong and the lead stays where it is.
  await form.getByLabel("Come back on").fill("");
  await form.getByRole("button", { name: "Park lead" }).click();
  await expect(form.getByText("Pick the date to come back to this lead.")).toBeVisible();
  // A date that has passed is refused too.
  await form.getByLabel("Come back on").fill("2020-01-01");
  await form.getByRole("button", { name: "Park lead" }).click();
  await expect(form.getByText("Pick a date after today.")).toBeVisible();
  expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe("NEW");

  await form.getByLabel("Come back on").fill(inDays(45));
  await form.getByLabel("Why (optional)").fill("Budget opens next quarter");
  await form.getByRole("button", { name: "Park lead" }).click();
  await expect(page.getByText("Lead parked for nurture")).toBeVisible();
  await expect(drawer.getByText(/^Being nurtured until /)).toBeVisible();
  await expect(drawer.getByText(/Why: Budget opens next quarter\./)).toBeVisible();
  await expect(drawer.getByRole("radiogroup", { name: "Status" })).toBeHidden();
  const stored = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
  expect(stored.status).toBe("NURTURE");
  expect(stored.nurtureReason).toBe("Budget opens next quarter");
  expect(stored.revisitAt).not.toBeNull();
  await expectNoHorizontalScroll(page);

  // Off the default list, on the nurture view with its date.
  await page.goto(`/leads?q=${q}`);
  await expect(page.getByText(/being nurtured and not shown here/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText(`${prefix} Lumwana Stores`)).toHaveCount(0);
  await page.getByRole("button", { name: "Show nurtured leads" }).click();
  await expect(page).toHaveURL(/status=NURTURE/);
  await expect(page.getByText(`${prefix} Lumwana Stores`).first()).toBeVisible();
  await expect(page.getByText(/Nurtured leads, soonest revisit first/)).toBeVisible();
  if (info.project.name === "desktop") {
    await expect(page.locator("[data-revisit]").first()).toBeVisible();
  }
  await expectNoHorizontalScroll(page);

  // Bring it back by hand.
  await page.goto(`/leads?q=${q}&status=NURTURE&open=${lead.id}`);
  await expect(async () => {
    await drawer.getByRole("button", { name: "Bring back now" }).click();
    await expect(page.getByText("Lead brought back")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect
    .poll(async () => (await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status)
    .toBe("CONTACTED");
  await page.goto(`/leads?q=${q}`);
  await expect(page.getByText(`${prefix} Lumwana Stores`).first()).toBeVisible({
    timeout: 20_000,
  });
});

test("a nurtured lead returns by itself on its date with a task for its owner", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-due-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const { lead } = await seedLead(prefix, {
    status: "NURTURE",
    revisitAt: new Date(Date.now() - 60_000),
    nurtureReason: "Asked us to call after the audit",
  });

  await signIn(page);
  // Having the app open is enough: the Tasks button's check brings due leads back.
  await page.goto("/leads");
  await expect
    .poll(async () => (await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status, {
      timeout: 30_000,
    })
    .toBe("CONTACTED");
  const task = await db.task.findFirstOrThrow({ where: { leadId: lead.id } });
  expect(task.title).toBe(`Revisit ${prefix} Lumwana Stores`);

  await page.goto(`/leads?q=${encodeURIComponent(prefix)}&open=${lead.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Lumwana Stores` });
  const panel = drawer.getByRole("region", { name: "Next steps" });
  await expect(panel.getByText(task.title)).toBeVisible({ timeout: 20_000 });
  await expect(drawer.getByRole("button", { name: "Not ready yet? Nurture" })).toBeVisible();
});
