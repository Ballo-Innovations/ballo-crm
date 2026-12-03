import { expect, test, type TestInfo } from "@playwright/test";

import { expectNoHorizontalScroll, e2eUser, signIn } from "./helpers";
import { db } from "./db";

// E15-06: on a deal, upload a file by button, see a refused file say why, download the file
// through the authorised route, rename it and delete it. Desktop and 390px.
const TAG = `E2EFL${Date.now().toString(36)}`.toUpperCase();
const suffix = (info: TestInfo) => `${info.project.name === "desktop" ? "D" : "M"}${info.retry}`;

test.afterAll(async () => {
  const deals = await db.opportunity.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  const ids = deals.map((d) => d.id);
  await db.attachment.deleteMany({ where: { opportunityId: { in: ids } } });
  await db.opportunity.deleteMany({ where: { id: { in: ids } } });
  await db.account.deleteMany({ where: { name: { startsWith: TAG } } });
  await db.$disconnect();
});

test("a file is uploaded, refused, downloaded, renamed and deleted on a deal", async ({
  page,
}, info) => {
  test.slow();
  const owner = await db.user.findUniqueOrThrow({ where: { email: e2eUser.email } });
  const account = await db.account.create({
    data: { name: `${TAG} ${suffix(info)} Co`, sector: "RETAIL", ownerId: owner.id },
  });
  const deal = await db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} ${suffix(info)} deal`,
      amount: 100,
      stage: "PROPOSE",
      closeDate: new Date("2030-06-30"),
      ownerId: owner.id,
      productCodes: [],
    },
  });

  await signIn(page);
  await page.goto(`/pipeline?open=${deal.id}`);
  const files = page.locator("[data-files-panel]");
  await expect(files.getByText("No files yet.", { exact: false })).toBeVisible({
    timeout: 20_000,
  });

  // Refused: a type that is not in the table says why, and nothing is listed.
  await files.getByLabel("Choose files to upload").setInputFiles({
    name: "setup.exe",
    mimeType: "application/x-msdownload",
    buffer: Buffer.from("MZ"),
  });
  await expect(files.locator("[data-file-refused]")).toContainText(
    "setup.exe isn't a file type we keep.",
  );

  // Uploaded by the button.
  await files.getByLabel("Choose files to upload").setInputFiles({
    name: "Site survey.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 site survey"),
  });
  await expect(page.getByText("File added")).toBeVisible();
  const row = files.locator('[data-file="Site survey.pdf"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText("20 B");
  await expectNoHorizontalScroll(page);

  // Downloaded through /files/{id}, with its name and bytes.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    row.getByRole("link", { name: "Download Site survey.pdf" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Site survey.pdf");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  expect(Buffer.concat(chunks).toString()).toBe("%PDF-1.4 site survey");

  // Signed out, the same link does not serve the file.
  const id = (await db.attachment.findFirstOrThrow({ where: { opportunityId: deal.id } })).id;
  const anon = await page.context().browser()!.newContext();
  const res = await anon.request.get(new URL(`/files/${id}`, page.url()).toString(), {
    maxRedirects: 0,
  });
  expect(res.status()).not.toBe(200);
  await anon.close();

  // Renamed, keeping its type.
  await row.getByRole("button", { name: "Rename Site survey.pdf" }).click();
  await files.getByLabel("File name").fill("Signed survey");
  await files.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("File renamed")).toBeVisible();
  const renamed = files.locator('[data-file="Signed survey.pdf"]');
  await expect(renamed).toBeVisible();

  // Deleted after confirming.
  await renamed.getByRole("button", { name: "Delete Signed survey.pdf" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Signed survey.pdf deleted")).toBeVisible();
  await expect(files.getByText("No files yet.", { exact: false })).toBeVisible();
  expect(await db.attachment.count({ where: { opportunityId: deal.id } })).toBe(0);
});
