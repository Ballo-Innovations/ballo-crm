import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db, withRole } from "./db";

// E14-02: tasks and next steps on a deal, a lead and an account, the next step on the board
// and the leads list, and the My tasks page with its overdue count.
const TAG = `e2e-tk-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  const accounts = (
    await db.account.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })
  ).map((a) => a.id);
  const tasks = (
    await db.task.findMany({
      where: {
        OR: [
          { title: { startsWith: TAG } },
          { account: { name: { startsWith: TAG } } },
          { opportunity: { name: { startsWith: TAG } } },
          { lead: { company: { startsWith: TAG } } },
        ],
      },
      select: { id: true },
    })
  ).map((t) => t.id);
  await db.auditLog.deleteMany({ where: { entity: "Task", entityId: { in: tasks } } });
  await db.task.deleteMany({ where: { id: { in: tasks } } });
  await db.engagementEvent.deleteMany({ where: { accountId: { in: accounts } } });
  await db.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
  await db.account.deleteMany({ where: { id: { in: accounts } } });
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

async function seedDeal(prefix: string) {
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const account = await db.account.create({
    data: { name: `${prefix} Kafue Foods`, sector: "RETAIL", ownerId: admin.id },
  });
  const opp = await db.opportunity.create({
    data: {
      name: `${prefix} Racks`,
      accountId: account.id,
      ownerId: admin.id,
      amount: 100_000_00,
      closeDate: new Date("2030-01-31"),
    },
  });
  return { admin, account, opp };
}

test("a deal gets a next step: add, validate, finish and log it, then plan the one after", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const { opp } = await seedDeal(prefix);
  const title = `${prefix} Call about pricing`;

  await signIn(page);
  await page.goto(`/pipeline?q=${encodeURIComponent(prefix)}&open=${opp.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Racks` });
  const panel = drawer.getByRole("region", { name: "Next steps" });
  await expect(panel.getByText("No next step yet. Add one so this deal keeps moving.")).toBeVisible(
    {
      timeout: 20_000,
    },
  );

  await expect(async () => {
    await panel.getByRole("button", { name: "Add task" }).click();
    await expect(panel.getByRole("form", { name: "Add task" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const form = panel.getByRole("form", { name: "Add task" });

  // Empty title: the field says what is wrong and nothing is saved.
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(form.getByText("Say what needs doing.")).toBeVisible();
  expect(await db.task.count({ where: { opportunityId: opp.id } })).toBe(0);

  // A missing date is refused too.
  await form.getByLabel("What needs doing").fill(title);
  await form.getByLabel("Due date").fill("");
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(form.getByText("Pick a due date.")).toBeVisible();

  await form.getByRole("radio", { name: "Call" }).click();
  await form.getByLabel("Due date").fill("2030-01-10");
  await form.getByLabel("Time").fill("09:30");
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText("Task added", { exact: true })).toBeVisible();
  const row = panel.getByRole("list", { name: "Open tasks" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(title);
  await expect(row).toContainText("Call · Due 10 Jan 2030, 09:30");
  // Stored in UTC: 09:30 in Lusaka is 07:30Z.
  const saved = await db.task.findFirstOrThrow({ where: { opportunityId: opp.id } });
  expect(saved.dueAt.toISOString()).toBe("2030-01-10T07:30:00.000Z");

  if (info.project.name === "desktop") {
    // The board card behind the drawer now carries the next step.
    const card = page.locator(`[data-deal-id="${opp.id}"]`);
    await expect(card.locator('[data-next-step="planned"]')).toContainText(title);
  }

  // Finish it and put it on the deal's timeline.
  await row.getByRole("checkbox", { name: `Mark ${title} done` }).click();
  const finish = panel.getByRole("form", { name: "Finish task" });
  await finish.getByLabel("How did it go? (optional)").fill("Agreed a 10% discount");
  await expect(finish.getByLabel("Also log it on the deal's timeline")).toBeChecked();
  await finish.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText("Task done and logged", { exact: true })).toBeVisible();
  await expect(panel.getByText("Done. What happens next?")).toBeVisible();
  await expect(drawer.getByRole("region", { name: "Activity" })).toContainText(title);

  if (info.project.name === "desktop") {
    await expect(
      page.locator(`[data-deal-id="${opp.id}"]`).locator('[data-next-step="none"]'),
    ).toContainText("No next step");
  }

  // The prompt leads straight to the next task.
  await panel.getByRole("button", { name: "Add the next step" }).click();
  const next = panel.getByRole("form", { name: "Add task" });
  await next.getByLabel("What needs doing").fill(`${prefix} Send the quote`);
  await next.getByRole("button", { name: "Add task" }).click();
  await expect(panel.getByRole("list", { name: "Open tasks" })).toContainText(
    `${prefix} Send the quote`,
  );

  // The finished one is kept, folded away, and can be reopened.
  await panel.getByText("Done (1)").click();
  await panel.getByRole("checkbox", { name: `Reopen ${title}` }).click();
  await expect(page.getByText("Task reopened", { exact: true })).toBeVisible();
  await expect(panel.getByRole("list", { name: "Open tasks" }).getByRole("listitem")).toHaveCount(
    2,
  );
  await expectNoHorizontalScroll(page);
});

test("an overdue task is marked, counted on the Tasks button, edited and deleted", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const { admin, account } = await seedDeal(prefix);
  const title = `${prefix} Renew the NDA`;
  await db.task.create({
    data: {
      title,
      dueAt: new Date("2026-01-05T08:00:00Z"),
      ownerId: admin.id,
      accountId: account.id,
    },
  });

  await signIn(page);
  await page.goto(`/accounts?q=${encodeURIComponent(prefix)}&open=${account.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Kafue Foods` });
  const panel = drawer.getByRole("region", { name: "Next steps" });
  const row = panel.getByRole("listitem").filter({ hasText: title });
  await expect(row.getByText("Overdue", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: /^My tasks, \d+ overdue$/ })).toBeVisible();
  await expect(page.getByTestId("tasks-badge")).toBeVisible();

  await expect(async () => {
    await row.getByRole("button", { name: `Edit ${title}` }).click();
    await expect(panel.getByRole("form", { name: "Edit task" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const form = panel.getByRole("form", { name: "Edit task" });
  await expect(form.getByLabel("Due date")).toHaveValue("2026-01-05");
  await expect(form.getByLabel("Time")).toHaveValue("10:00");
  await form.getByLabel("What needs doing").fill(`${title} today`);
  await form.getByLabel("Due date").fill("2030-02-01");
  await form.getByRole("button", { name: "Save task" }).click();
  await expect(page.getByText("Task saved", { exact: true })).toBeVisible();
  const moved = panel.getByRole("listitem").filter({ hasText: `${title} today` });
  await expect(moved).toContainText("Due 1 Feb 2030, 10:00");
  await expect(moved.getByText("Overdue", { exact: true })).toHaveCount(0);

  // Deleting asks first, and names the task.
  await moved.getByRole("button", { name: `Delete ${title} today` }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(`Delete "${title} today"?`);
  await confirm.getByRole("button", { name: "Delete task" }).click();
  await expect(page.getByText("Task deleted", { exact: true })).toBeVisible();
  await expect(panel.getByText("No tasks on this account yet.")).toBeVisible();
  expect(await db.task.count({ where: { accountId: account.id } })).toBe(0);
});

test("a lead's next step shows on the leads list, and My tasks groups what is due", async ({
  page,
}, info) => {
  test.slow();
  const prefix = `${TAG}-${info.project.name}${info.repeatEachIndex}${info.retry}`;
  const admin = await db.user.findFirstOrThrow({ where: withRole("ADMIN") });
  const lead = await db.lead.create({
    data: { company: `${prefix} Lumwana Stores`, contactName: "Mutale Bwalya", ownerId: admin.id },
  });
  const late = `${prefix} Chase the reply`;
  await db.task.create({
    data: {
      title: late,
      dueAt: new Date("2026-01-05T08:00:00Z"),
      ownerId: admin.id,
      leadId: lead.id,
    },
  });

  await signIn(page);
  await page.goto(`/leads?q=${encodeURIComponent(prefix)}`);
  if (info.project.name === "desktop") {
    const cell = page.locator('[data-next-step="overdue"]');
    await expect(cell).toContainText(late);
    await expect(cell).toContainText("Was due");
  }

  await page.goto(`/leads?q=${encodeURIComponent(prefix)}&open=${lead.id}`);
  const drawer = page.getByRole("dialog", { name: `${prefix} Lumwana Stores` });
  const panel = drawer.getByRole("region", { name: "Next steps" });
  await expect(panel.getByRole("listitem").filter({ hasText: late })).toBeVisible({
    timeout: 20_000,
  });
  await expect(async () => {
    await panel.getByRole("button", { name: "Add task" }).click();
    await expect(panel.getByRole("form", { name: "Add task" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  const form = panel.getByRole("form", { name: "Add task" });
  const soon = `${prefix} Send the brochure`;
  await form.getByLabel("What needs doing").fill(soon);
  await form.getByLabel("Due date").fill("2030-03-01");
  await form.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText("Task added", { exact: true })).toBeVisible();

  // My tasks, reached from the top bar.
  await page.getByRole("link", { name: /^My tasks/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My tasks" })).toBeVisible();
  const overdue = page.getByRole("region", { name: /^Overdue/ });
  const upcoming = page.getByRole("region", { name: /^Upcoming/ });
  const lateRow = overdue.getByRole("listitem").filter({ hasText: late });
  await expect(lateRow).toBeVisible();
  await expect(upcoming.getByRole("listitem").filter({ hasText: soon })).toBeVisible();
  await expect(lateRow.getByRole("link", { name: `${prefix} Lumwana Stores` })).toHaveAttribute(
    "href",
    `/leads?open=${lead.id}`,
  );
  await expectNoHorizontalScroll(page);

  await lateRow.getByRole("checkbox", { name: `Mark ${late} done` }).click();
  await expect(page.getByText("Task done", { exact: true })).toBeVisible();
  await expect(overdue.getByRole("listitem").filter({ hasText: late })).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: /^Done/ }).getByRole("listitem").filter({ hasText: late }),
  ).toBeVisible();
  // Everyone's tasks are one click away for an admin.
  await page.getByRole("tab", { name: "Everyone's" }).click();
  await expect(page).toHaveURL(/scope=team/);
  await expect(page.getByRole("tab", { name: "Everyone's" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
