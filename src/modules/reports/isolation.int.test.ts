import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { deleteReport, shareReport } from "./mutations";
import { getReport, listReports, runReport } from "./queries";

// E17-07, ADR-005: one organisation's reports, shared or not, and its records never show in
// another's, and cannot be changed from it.
const TAG = `rpi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let reportA: string;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  await a.db.account.create({
    data: { name: `${TAG} A account`, sector: "MINING", ownerId: adminA.id },
  });
  reportA = (
    await a.db.savedReport.create({
      data: {
        name: "A accounts",
        ownerId: adminA.id,
        shared: true,
        definition: { source: "accounts" },
      },
    })
  ).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("reports across organisations", () => {
  it("another organisation's shared report is not listed, opened or changed", async () => {
    expect((await listReports(adminB)).map((r) => r.id)).not.toContain(reportA);
    expect((await caught(getReport(adminB, reportA))).code).toBe("NOT_FOUND");
    expect((await caught(shareReport(adminB, reportA, false))).code).toBe("NOT_FOUND");
    expect((await caught(deleteReport(adminB, reportA))).code).toBe("NOT_FOUND");
  });

  it("a run reads only the runner's organisation", async () => {
    const r = await runReport(adminB, {
      source: "accounts",
      filters: [{ field: "name", op: "contains", value: TAG }],
    });
    expect(r.total).toBe(0);
  });
});
