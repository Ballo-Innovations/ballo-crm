import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { expectNoHorizontalScroll, signIn } from "./helpers";
import { db } from "./db";

// CSV export of the lists and CSV import of leads. Each run imports its own leads and removes them.
const TAG = `e2e-csv-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test.afterAll(async () => {
  await db.lead.deleteMany({ where: { company: { startsWith: TAG } } });
  await db.$disconnect();
});

test("exports each list as CSV with its filters", async ({ page }) => {
  test.slow();
  await signIn(page);

  await page.goto("/leads?status=NEW");
  const leadsLink = page.getByRole("link", { name: "Export CSV" });
  await expect(leadsLink).toHaveAttribute("href", "/api/v1/export/leads.csv?status=NEW");
  const [download] = await Promise.all([page.waitForEvent("download"), leadsLink.click()]);
  expect(download.suggestedFilename()).toMatch(/^ballocrm-leads-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await readFile((await download.path())!, "utf8");
  const [header, ...rows] = text.replace(/^﻿/, "").trim().split("\r\n");
  expect(header).toBe(
    "Company,Contact name,Email,Phone,Sector,Source,Status,Notes,Channel,Owner,Created",
  );
  expect(rows.length).toBeGreaterThan(0);
  await expectNoHorizontalScroll(page);

  await page.goto("/accounts");
  const accounts = await page.request.get(
    (await page.getByRole("link", { name: "Export CSV" }).getAttribute("href"))!,
  );
  expect(accounts.headers()["content-type"]).toContain("text/csv");
  expect(await accounts.text()).toMatch(/ARR \(ZMW\)[\s\S]*\r\n[\s\S]*\d+\.\d{2},\d+\.\d{2}\r\n/);

  await page.goto("/pipeline");
  const deals = await page.request.get(
    (await page.getByRole("link", { name: "Export CSV" }).getAttribute("href"))!,
  );
  expect(await deals.text()).toContain("Amount (ZMW)");
});

test("imports leads from a CSV, showing and skipping the bad row", async ({ page }, info) => {
  test.slow();
  const prefix = `${TAG} ${info.project.name}`;
  await signIn(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const dialog = page.getByRole("dialog", { name: "Import leads" });
  await expect(dialog.getByRole("link", { name: "Download the template" })).toBeVisible();

  const csv = [
    "Company,Contact name,Email,Sector",
    `${prefix} Good One,Ruth Phiri,ruth@one.example,Retail`,
    `${prefix} Bad,Ben Tembo,not-an-email,`,
    `"${prefix} Good, Two",Mary Banda,,MINING`,
  ].join("\n");
  await dialog.getByLabel("CSV file").setInputFiles({
    name: "leads.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(
    dialog.getByText("2 rows ready to import, 1 row with errors will be skipped"),
  ).toBeVisible();
  await expect(dialog.getByText("Email: Enter a valid email, like name@company.zm.")).toBeVisible();
  await expectNoHorizontalScroll(page);

  await dialog.getByRole("button", { name: "Import 2 leads" }).click();
  await expect(dialog.getByText("Imported 2 leads. Skipped 1 row:")).toBeVisible();
  await expect(dialog.getByText(/^Line 3: Email/)).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.getByRole("searchbox", { name: "Search leads" }).fill(prefix);
  await expect(page.locator("[data-lead-company]:visible", { hasText: prefix })).toHaveCount(2);
  expect(await db.lead.count({ where: { company: { startsWith: prefix } } })).toBe(2);
});

test("rejects a file without the required columns", async ({ page }) => {
  await signIn(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const dialog = page.getByRole("dialog", { name: "Import leads" });
  await dialog.getByLabel("CSV file").setInputFiles({
    name: "wrong.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Email\na@b.zm"),
  });
  await expect(dialog.getByRole("alert")).toHaveText(
    "The file needs these columns: Company, Contact name.",
  );
});
