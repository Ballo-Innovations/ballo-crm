import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { importLeads, previewLeadImport } from "./mutations";
import { exportCsv } from "./queries";
import { parseCsv } from "./service";

// CSV export and lead import against a real database, in an organisation of the test's own.
const TAG = `csv${Date.now().toString(36)}`;
let org: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

/** The first column of every data row, sorted. */
const names = (csv: string) =>
  parseCsv(csv)
    .slice(1)
    .map((r) => r[0])
    .sort();

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  otherRep = await org.user("other", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER", null);
  readonly = await org.user("ro", "READONLY", null);

  const mine = await org.db.account.create({
    data: { name: `${TAG} Mine Mining`, sector: "MINING", ownerId: rep.id },
  });
  const theirs = await org.db.account.create({
    data: { name: `${TAG} Their Bank`, sector: "BANKING", ownerId: otherRep.id },
  });
  const close = new Date("2027-01-31T00:00:00.000Z");
  await org.db.opportunity.createMany({
    data: [
      {
        name: `${TAG} Mine deal`,
        accountId: mine.id,
        ownerId: rep.id,
        amount: 100050,
        closeDate: close,
      },
      {
        name: `${TAG} Their deal`,
        accountId: theirs.id,
        ownerId: otherRep.id,
        amount: 200000,
        closeDate: close,
      },
    ],
  });
  await org.db.lead.createMany({
    data: [
      { company: `${TAG} Rep lead`, contactName: "A", ownerId: rep.id, sector: "RETAIL" },
      { company: `${TAG} Other lead`, contactName: "B", ownerId: otherRep.id, sector: "MINING" },
      { company: `${TAG} Pool lead`, contactName: "C", ownerId: null, sector: "RETAIL" },
    ],
  });
});

afterAll(() => org.remove());

describe("exportCsv", () => {
  it("exports only the leads a rep may see, with the list's filters", async () => {
    const { csv } = await exportCsv(rep, "leads", { q: TAG });
    expect(names(csv)).toEqual([`${TAG} Pool lead`, `${TAG} Rep lead`]);
    const filtered = await exportCsv(manager, "leads", { q: TAG, sector: "MINING" });
    expect(names(filtered.csv)).toEqual([`${TAG} Other lead`]);
  });

  it("exports accounts and deals through the same visibility rules as the lists", async () => {
    expect(names((await exportCsv(rep, "accounts", { q: TAG })).csv)).toEqual([
      `${TAG} Mine Mining`,
    ]);
    expect(names((await exportCsv(manager, "accounts", { q: TAG })).csv)).toHaveLength(2);
    const deals = parseCsv((await exportCsv(rep, "opportunities", { q: TAG })).csv);
    expect(deals.slice(1).map((r) => [r[0], r[3], r[8]])).toEqual([
      [`${TAG} Mine deal`, "1000.50", "2027-01-31T00:00:00.000Z"],
    ]);
    expect(names((await exportCsv(readonly, "opportunities", { q: TAG })).csv)).toHaveLength(2);
  });

  it("audits the export and refuses a signed-out caller", async () => {
    await exportCsv(manager, "accounts", { q: TAG });
    const log = await org.db.auditLog.findFirst({
      where: { actorId: manager.id, action: "EXPORT", entity: "Account" },
    });
    expect(log).not.toBeNull();
    expect((await caught(exportCsv(null, "leads", {}))).code).toBe("UNAUTHENTICATED");
  });
});

const file = [
  "Company,Contact name,Email,Phone,Sector,Status",
  `${TAG} Imported One,Ruth Phiri,ruth@one.example,097 712 3456,Retail,New`,
  `${TAG} Imported Bad,Ben,not-an-email,,,`,
  `"${TAG} Imported, Two",Mary Banda,,,MINING,contacted`,
].join("\n");

describe("lead import", () => {
  it("previews every row with its errors and writes nothing", async () => {
    const preview = await previewLeadImport(rep, { csv: file });
    expect(preview).toMatchObject({ valid: 2, invalid: 1 });
    expect(preview.rows[1]).toMatchObject({
      line: 3,
      errors: ["Email: Enter a valid email, like name@company.zm."],
    });
    expect(await org.db.lead.count({ where: { company: { contains: "Imported" } } })).toBe(0);
  });

  it("imports the valid rows as the rep's own, skips the bad one and audits it once", async () => {
    const result = await importLeads(rep, { csv: file });
    expect(result).toEqual({
      imported: 2,
      skipped: [{ line: 3, errors: ["Email: Enter a valid email, like name@company.zm."] }],
    });
    const leads = await org.db.lead.findMany({
      where: { company: { contains: "Imported" } },
      orderBy: { company: "asc" },
    });
    expect(leads.map((l) => [l.company, l.ownerId, l.status, l.sector, l.phone])).toEqual([
      [`${TAG} Imported One`, rep.id, "NEW", "RETAIL", "+260977123456"],
      [`${TAG} Imported, Two`, rep.id, "CONTACTED", "MINING", null],
    ]);
    const audit = await org.db.auditLog.findMany({
      where: { actorId: rep.id, entity: "Lead", entityId: "csv-import" },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.after).toMatchObject({ imported: 2, skippedLines: [3] });
  });

  it("sends a manager's imported leads to the pool", async () => {
    await importLeads(manager, { csv: `Company,Contact name\n${TAG} Pooled,Ann` });
    const lead = await org.db.lead.findFirst({ where: { company: `${TAG} Pooled` } });
    expect(lead?.ownerId).toBeNull();
  });

  it("refuses roles that cannot create leads, and files with nothing to import", async () => {
    expect((await caught(importLeads(readonly, { csv: file }))).code).toBe("FORBIDDEN");
    expect((await caught(previewLeadImport(readonly, { csv: file }))).code).toBe("FORBIDDEN");
    const none = await caught(importLeads(rep, { csv: "Company,Contact name\n,\nx," }));
    expect(none.message).toBe("No row in the file can be imported.");
    const noCols = await caught(previewLeadImport(rep, { csv: "Email\na@b.zm" }));
    expect(noCols.message).toBe("The file needs these columns: Company, Contact name.");
  });
});
