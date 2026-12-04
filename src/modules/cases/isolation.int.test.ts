import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createCase, createCaseFromApi, moveCase, updateCase } from "./mutations";
import { listCases, openCaseCounts } from "./queries";

// E19-05, ADR-005: another organisation cannot see, change or file cases on this one's accounts.
const TAG = `csi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let a: TestOrg;
let b: TestOrg;
let accountId: string;
let caseId: string;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  const rep = await a.user("rep", "REP");
  accountId = (
    await a.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  caseId = (await createCase(rep, accountId, { subject: "Link down", severity: "CRITICAL" })).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("cases isolation", () => {
  it("B's admin cannot list, count, move, edit or file a case on A's account", async () => {
    const admin = await b.user("adm", "ADMIN");
    expect(await listCases(admin, accountId)).toBeNull();
    expect(await openCaseCounts(b.db, accountId)).toEqual([]);
    expect((await caught(moveCase(admin, caseId, { status: "RESOLVED" }))).code).toBe("NOT_FOUND");
    expect((await caught(updateCase(admin, caseId, { subject: "x", severity: "LOW" }))).code).toBe(
      "NOT_FOUND",
    );
    expect(
      (await caught(createCase(admin, accountId, { subject: "x", severity: "LOW" }))).code,
    ).toBe("NOT_FOUND");
    expect((await caught(createCaseFromApi(admin, { accountId, subject: "x" }))).code).toBe(
      "NOT_FOUND",
    );
    expect(await b.db.insight.count({ where: { type: "OPEN_CASE" } })).toBe(0);
    expect((await a.db.supportCase.findUniqueOrThrow({ where: { id: caseId } })).status).toBe(
      "OPEN",
    );
  });
});
