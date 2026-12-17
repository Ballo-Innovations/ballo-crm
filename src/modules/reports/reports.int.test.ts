import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  addStarterReports,
  createReport,
  deleteReport,
  pinReport,
  shareReport,
  updateReport,
} from "./mutations";
import {
  getReport,
  listReports,
  pinnedReports,
  reportCsvFor,
  reportLabels,
  runReport,
} from "./queries";
import { parseDefinition } from "./service";

// E17-07: people build reports from fixed sources, see only records they may see, save them,
// share them (managers), pin them to the dashboard and export them as CSV.
const TAG = `rp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let other: SessionUser;

const byStage = {
  source: "deals",
  filters: [{ field: "account", op: "contains", value: TAG }],
  groupBy: "stage",
  measure: { fn: "sum", field: "amount" },
  view: "bar",
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  other = await org.user("rep2", "REP");
  const mine = await org.db.account.create({
    data: { name: `${TAG} Kafue Mills`, sector: "MINING", ownerId: rep.id },
  });
  const theirs = await org.db.account.create({
    data: { name: `${TAG} Mwela Agro`, sector: "RETAIL", ownerId: other.id },
  });
  const close = new Date("2031-03-01T00:00:00Z");
  await org.db.opportunity.createMany({
    data: [
      {
        accountId: mine.id,
        name: "Fibre",
        amount: 100_000,
        stage: "QUALIFY",
        closeDate: close,
        ownerId: rep.id,
      },
      {
        accountId: mine.id,
        name: "Tower",
        amount: 300_000,
        stage: "CLOSED_WON",
        closeDate: close,
        ownerId: rep.id,
      },
      {
        accountId: theirs.id,
        name: "Link",
        amount: 900_000,
        stage: "QUALIFY",
        closeDate: close,
        ownerId: other.id,
      },
    ],
  });
});

afterAll(async () => {
  await org?.remove();
});

describe("running a report", () => {
  it("a manager sees every deal; a rep only their own", async () => {
    const all = await runReport(manager, byStage);
    expect(all.groups?.map((g) => [g.key, g.value])).toEqual([
      ["QUALIFY", 1_000_000],
      ["CLOSED_WON", 300_000],
    ]);
    const own = await runReport(rep, byStage);
    expect(own.groups?.map((g) => [g.key, g.value])).toEqual([
      ["CLOSED_WON", 300_000],
      ["QUALIFY", 100_000],
    ]);
  });

  it("refuses a definition naming a field the source does not have", async () => {
    const err = await caught(runReport(manager, { source: "deals", columns: ["password"] }));
    expect(err.code).toBe("VALIDATION");
  });

  it("exports every matching row as CSV, scoped like the screen", async () => {
    const csv = await reportCsvFor(
      rep,
      parseDefinition({ source: "deals", columns: ["name", "amount"], filters: byStage.filters }),
    );
    // Page review: the headers are in the organisation's words, a B2B deal is an Opportunity.
    expect(csv.split("\r\n").filter(Boolean).sort()).toEqual(
      ["Opportunity,Amount", "Fibre,100000", "Tower,300000"].sort(),
    );
  });
});

describe("saved reports", () => {
  let id: string;

  it("anyone who sees records saves their own; audited", async () => {
    id = (await createReport(rep, { name: "My stages", definition: byStage })).id;
    expect(
      await platformDb.auditLog.count({
        where: { organisationId: org.id, entity: "SavedReport", entityId: id, action: "CREATE" },
      }),
    ).toBe(1);
    expect((await listReports(rep)).map((r) => r.name)).toContain("My stages");
    expect((await listReports(other)).map((r) => r.id)).not.toContain(id);
  });

  it("only the owner changes it; a rep may not share", async () => {
    expect((await caught(updateReport(other, id, { name: "x", definition: byStage }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(shareReport(rep, id, true))).code).toBe("FORBIDDEN");
    await updateReport(rep, id, { name: "Renamed", definition: byStage });
    expect((await getReport(rep, id)).name).toBe("Renamed");
  });

  it("a manager shares a report; others open it but not change it", async () => {
    const shared = (await createReport(manager, { name: "Team stages", definition: byStage })).id;
    await shareReport(manager, shared, true);
    const seen = await getReport(rep, shared);
    expect(seen).toMatchObject({ mine: false, shared: true });
    expect((await caught(deleteReport(rep, shared))).code).toBe("FORBIDDEN");
    // Run by the rep, a shared report still shows only the rep's records.
    expect((await runReport(rep, seen.definition)).groups?.map((g) => g.value)).toEqual([
      300_000, 100_000,
    ]);
  });

  it("pins to the owner's dashboard, run fresh", async () => {
    await pinReport(rep, id, true);
    const pinned = await pinnedReports(rep);
    expect(pinned.map((p) => p.report.id)).toEqual([id]);
    expect(pinned[0]!.result.groups?.length).toBe(2);
    expect(await pinnedReports(other)).toEqual([]);
  });

  it("deletes; audited", async () => {
    await deleteReport(rep, id);
    expect((await caught(getReport(rep, id))).code).toBe("NOT_FOUND");
    expect(
      await platformDb.auditLog.count({
        where: { organisationId: org.id, entity: "SavedReport", entityId: id, action: "DELETE" },
      }),
    ).toBe(1);
  });

  it("starter reports are added once, and all run", async () => {
    expect(await addStarterReports(other)).toBe(5);
    expect(await addStarterReports(other)).toBe(0);
    for (const r of (await listReports(other)).filter((x) => x.mine)) {
      await expect(runReport(other, r.definition)).resolves.toBeTruthy();
    }
  });
});

// Page review: a report reads stored keys in the organisation's words, not DISCOVER.
describe("the organisation's words", () => {
  it("names each deal stage as the organisation does, and activity types in its words", async () => {
    await org.db.pipelineStage.updateMany({
      where: { key: "QUALIFY" },
      data: { name: "Sounding out" },
    });
    const labels = await reportLabels(rep);
    expect(labels.deals.stage).toMatchObject({ QUALIFY: "Sounding out" });
    expect(labels.deals.stage?.CLOSED_WON).toEqual(expect.any(String));
    expect(labels.activities.type?.MEETING).toEqual(expect.any(String));
    expect(labels.accounts.tier).toBeDefined();
    expect(labels.leads).toEqual({});
  });
});
