import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { fillBlanks, mergeRecords } from "./mutations";
import { findDuplicateMatches, listDuplicates } from "./queries";

// E18-04, ADR-005: a merge cannot cross organisations, and one organisation's records are never
// listed as, or matched against, another's duplicates.
const TAG = `dupi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let leadA: string;
let leadB: string;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  leadA = (
    await a.db.lead.create({
      data: { company: `${TAG} Twin Co`, contactName: "A", email: "x@twin.example" },
    })
  ).id;
  leadB = (
    await b.db.lead.create({
      data: { company: `${TAG} Twin Co`, contactName: "B", email: "x@twin.example" },
    })
  ).id;
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("duplicates across organisations", () => {
  it("the same company in two organisations is not a pair, nor a match", async () => {
    expect((await listDuplicates(adminA, "LEAD")).pairs).toEqual([]);
    expect(
      (await findDuplicateMatches(adminB, "LEAD", { company: `${TAG} Twin Co` })).map((m) => m.id),
    ).toEqual([leadB]);
  });

  it("B cannot merge or fill A's records, even naming them by id", async () => {
    expect(
      (await caught(mergeRecords(adminB, { entity: "LEAD", keepId: leadB, mergeId: leadA }))).code,
    ).toBe("NOT_FOUND");
    expect((await caught(fillBlanks(adminB, "LEAD", leadA, { phone: "0971234567" }))).code).toBe(
      "NOT_FOUND",
    );
    expect(await a.db.lead.findUniqueOrThrow({ where: { id: leadA } })).toMatchObject({
      phone: null,
    });
    expect(await b.db.mergeLog.count({})).toBe(0);
  });
});
