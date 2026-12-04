import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { DEMO_ORG_ID, db } from "./db";
import { e2eUser, expectNoHorizontalScroll, signIn } from "./helpers";

// E13-08: the review queue on /leads. A reviewer accepts a suggestion, rejects one with a reason,
// merges one into an open lead, bulk rejects, filters by source and confidence, and sees the
// evidence and conversation in the drawer. A second organisation sees none of the demo's
// suggestions (its queue is empty). Each test makes its own leads, tagged, and removes them.
const RUN = `e2erq${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function tagFor(info: TestInfo) {
  return `${RUN}${info.project.name.replace(/\W/g, "")}${info.retry}`;
}

async function suggestion(
  tag: string,
  name: string,
  data: {
    sourceKey?: string;
    channel?: "TENDER" | "NEWS" | "WHATSAPP";
    confidence?: number;
    status?: "SUGGESTED" | "NEW";
    quote?: string;
    message?: string;
  } = {},
) {
  const lead = await db.lead.create({
    data: {
      company: `${tag} ${name}`,
      contactName: `${name} Contact`,
      status: data.status ?? "SUGGESTED",
      sourceKey: data.sourceKey ?? "tenders",
      channel: data.channel ?? "TENDER",
      confidence: data.confidence ?? 72,
      fitScore: 64,
      grade: "GOLD",
      evidence: data.quote
        ? {
            create: [
              {
                url: `https://tenders.example.zm/${tag}/${name}`,
                title: `${name} notice`,
                snippet: data.quote,
                kind: "NOTICE",
              },
            ],
          }
        : undefined,
      messages: data.message
        ? { create: [{ channel: data.channel ?? "WHATSAPP", direction: "IN", body: data.message }] }
        : undefined,
    },
  });
  return lead.id;
}

async function openQueue(page: Page, tag: string, extra = "") {
  await page.goto(`/leads?view=suggested&q=${encodeURIComponent(tag)}${extra}`);
  await expect(page.getByRole("link", { name: /^Suggested \(\d+\)$/ })).toBeVisible();
}

const row = (page: Page, text: string) =>
  page
    .locator(":is(tr, li)", { has: page.getByText(text, { exact: true }) })
    .filter({ visible: true })
    .first();

test.afterAll(async () => {
  await db.lead.deleteMany({
    where: { organisationId: DEMO_ORG_ID, company: { startsWith: RUN } },
  });
  await db.$disconnect();
});

test("a reviewer sees the evidence and accepts a suggestion", async ({ page }, info) => {
  test.slow();
  const tag = tagFor(info);
  const id = await suggestion(tag, "Accept Me", {
    channel: "WHATSAPP",
    sourceKey: "whatsapp",
    quote: "We need fibre to our depot in Chipata.",
    message: "Hello, do you have fibre in Chipata?",
  });
  await signIn(page);
  await page.goto("/leads");
  await page.getByRole("link", { name: /^Suggested \(\d+\)$/ }).click();
  await expect(page).toHaveURL(/view=suggested/);
  await openQueue(page, tag);

  // The row shows the source, confidence, fit and the first quote.
  const r = row(page, `${tag} Accept Me`);
  await expect(r).toContainText("WhatsApp");
  await expect(r.getByText("Gold · 64")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await r.getByText(`${tag} Accept Me`, { exact: true }).click();
  const drawer = page.getByRole("dialog", { name: `${tag} Accept Me` });
  await expect(drawer.getByText("We need fibre to our depot in Chipata.")).toBeVisible();
  await expect(drawer.getByText("Hello, do you have fibre in Chipata?")).toBeVisible();
  await expect(drawer.getByRole("link", { name: /Accept Me notice/ })).toHaveAttribute(
    "href",
    `https://tenders.example.zm/${tag}/Accept Me`,
  );
  await expectNoHorizontalScroll(page);

  await drawer.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByText("Lead accepted")).toBeVisible();
  await expect(page.getByText(`${tag} Accept Me`, { exact: true })).toHaveCount(0);
  expect((await db.lead.findUniqueOrThrow({ where: { id } })).status).toBe("NEW");

  // Now a worked lead: it is on the leads list.
  await page.goto(`/leads?q=${encodeURIComponent(tag)}`);
  await expect(row(page, `${tag} Accept Me`)).toBeVisible();
});

test("a reviewer must pick a reason to reject, and the reason is kept", async ({ page }, info) => {
  test.slow();
  const tag = tagFor(info);
  const id = await suggestion(tag, "Reject Me", { quote: "Bids for a radio link." });
  await signIn(page);
  await openQueue(page, tag, `&open=${id}`);
  const drawer = page.getByRole("dialog", { name: `${tag} Reject Me` });
  await drawer.getByRole("button", { name: "Reject", exact: true }).click();

  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByRole("button", { name: "Reject" })).toBeDisabled();
  await confirm.getByRole("radio", { name: "Outside the area we serve" }).check();
  await confirm.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("Lead rejected")).toBeVisible();
  const saved = await db.lead.findUniqueOrThrow({ where: { id } });
  expect(saved).toMatchObject({ status: "REJECTED", rejectedReason: "Outside the area we serve" });

  // It is in the rejected list with its reason, and not on the leads list.
  await page.goto(`/leads?view=rejected&q=${encodeURIComponent(tag)}`);
  await expect(row(page, `${tag} Reject Me`)).toContainText("Outside the area we serve");
  await page.goto(`/leads?q=${encodeURIComponent(tag)}`);
  await expect(page.getByText(`${tag} Reject Me`, { exact: true })).toHaveCount(0);
});

test("a reviewer merges a suggestion into an open lead", async ({ page }, info) => {
  test.slow();
  const tag = tagFor(info);
  const from = await suggestion(tag, "Merge From", { quote: "A second notice." });
  const into = await suggestion(tag, "Merge Into", { status: "NEW" });
  await signIn(page);
  await openQueue(page, tag, `&open=${from}`);
  const drawer = page.getByRole("dialog", { name: `${tag} Merge From` });
  await drawer.getByRole("button", { name: "Merge", exact: true }).click();
  await drawer.getByLabel("Merge into which lead").fill(`${tag} Merge Into`);
  await drawer
    .getByRole("list", { name: "Leads to merge into" })
    .getByRole("button", { name: new RegExp(`${tag} Merge Into`) })
    .click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Merge" }).click();
  await expect(page.getByText(`Merged into ${tag} Merge Into`)).toBeVisible();
  expect((await db.lead.findUniqueOrThrow({ where: { id: from } })).status).toBe("REJECTED");
  expect(await db.leadEvidence.count({ where: { leadId: into } })).toBe(1);
});

test("filters combine, and bulk reject asks for one reason", async ({ page }, info) => {
  test.slow();
  const tag = tagFor(info);
  await suggestion(tag, "High Tender", { confidence: 88 });
  await suggestion(tag, "Low Tender", { confidence: 25 });
  await suggestion(tag, "High News", { sourceKey: "news", channel: "NEWS", confidence: 80 });
  await signIn(page);
  await openQueue(page, tag);
  await expect(page.getByText(new RegExp(`^${tag} `))).toHaveCount(3);

  // Source: Tenders, then confidence: High. Only the high tender is left.
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("checkbox", { name: "Tenders", exact: true }).click();
  await page.getByRole("checkbox", { name: "High (70 and over)", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/source=tenders/);
  await expect(page).toHaveURL(/confidence=HIGH/);
  await expect(row(page, `${tag} High Tender`)).toBeVisible();
  await expect(page.getByText(`${tag} Low Tender`, { exact: true })).toHaveCount(0);
  await expect(page.getByText(`${tag} High News`, { exact: true })).toHaveCount(0);

  // Came in via covers the new channels.
  await page.goto(`/leads?view=suggested&q=${encodeURIComponent(tag)}&channel=NEWS`);
  await expect(row(page, `${tag} High News`)).toBeVisible();
  await expect(page.getByText(`${tag} High Tender`, { exact: true })).toHaveCount(0);

  // Bulk: select the two tenders and reject them with one reason.
  await openQueue(page, tag, "&source=tenders");
  for (const name of ["High Tender", "Low Tender"]) {
    await row(page, `${tag} ${name}`).getByRole("checkbox", { name: "Select row" }).check();
  }
  const bulk = page.getByRole("region", { name: "Bulk review" });
  await expect(bulk).toContainText("2 selected");
  await bulk.getByRole("button", { name: "Reject 2" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("radio", { name: "Too small" }).check();
  await confirm.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("2 leads rejected")).toBeVisible();
  expect(
    await db.lead.count({
      where: { company: { startsWith: tag }, status: "REJECTED", rejectedReason: "Too small" },
    }),
  ).toBe(2);
  await expectNoHorizontalScroll(page);
});

test("another organisation sees none of these suggestions: its queue is empty", async ({
  page,
}, info) => {
  test.slow();
  const tag = tagFor(info);
  await suggestion(tag, "Demo Only");
  const admin = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const slug = tag.toLowerCase();
  const second = await db.organisation.create({
    data: {
      name: `${tag} Second Co`,
      slug,
      status: "ACTIVE",
      plan: "ENTERPRISE",
      onboardedAt: new Date(),
    },
  });
  const email = `${slug}@test.local`;
  await db.user.create({
    data: {
      email,
      name: `${tag} Admin`,
      password: admin.password,
      lastOrganisationId: second.id,
      memberships: { create: [{ organisationId: second.id, role: "ADMIN" }] },
    },
  });
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(e2eUser.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 30_000 });

  await page.goto("/leads?view=suggested");
  await expect(page.getByRole("link", { name: "Suggested (0)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No suggestions waiting" })).toBeVisible();
  await expect(page.getByText(`${tag} Demo Only`)).toHaveCount(0);
  await expect(page.getByText(/Infratel/i)).toHaveCount(0);
  await expectNoHorizontalScroll(page);
});
