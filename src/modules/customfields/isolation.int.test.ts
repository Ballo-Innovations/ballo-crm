import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";

import { deleteCustomField, updateCustomField } from "./mutations";
import { customFilterIds, customTextIds, listActiveDefs, listCustomFields } from "./queries";

// E18-03, ADR-005: one organisation's custom fields and values are not seen, changed, counted
// or matched by another, even with the same field key.
const TAG = `cfi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let fieldA: string;

beforeAll(async () => {
  a = await createTestOrg(`${TAG}-a`);
  b = await createTestOrg(`${TAG}-b`);
  adminA = await a.user("admin", "ADMIN");
  adminB = await b.user("admin", "ADMIN");
  fieldA = (
    await a.db.customFieldDef.create({
      data: {
        entity: "LEAD",
        key: "region",
        label: "Region",
        type: "SELECT",
        options: ["Lusaka", "Copperbelt"],
      },
    })
  ).id;
  await b.db.customFieldDef.create({
    data: { entity: "LEAD", key: "region", label: "Region", type: "TEXT" },
  });
  await a.db.lead.create({
    data: { company: `${TAG} A lead`, contactName: "A", customFields: { region: "Lusaka" } },
  });
  await b.db.lead.create({
    data: { company: `${TAG} B lead`, contactName: "B", customFields: { region: "Lusaka" } },
  });
});

afterAll(async () => {
  await b?.remove();
  await a?.remove();
});

describe("custom fields across organisations", () => {
  it("each sees only its own fields, and counts only its own values", async () => {
    expect((await listActiveDefs(adminB)).map((d) => d.type)).toEqual(["TEXT"]);
    const view = await listCustomFields(adminA, "LEAD");
    expect(view.fields.map((f) => [f.key, f.used])).toEqual([["region", 1]]);
  });

  it("B cannot change or delete A's field by its id", async () => {
    expect((await caught(updateCustomField(adminB, fieldA, { label: "Taken" }))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(deleteCustomField(adminB, fieldA))).code).toBe("NOT_FOUND");
    expect((await a.db.customFieldDef.findUniqueOrThrow({ where: { id: fieldA } })).label).toBe(
      "Region",
    );
  });

  it("filters and text search match only the organisation's own records", async () => {
    const defsB = await listActiveDefs(adminB);
    const ids = await customFilterIds(b.id, "LEAD", defsB, { region: ["__set"] });
    const textIds = await customTextIds(b.id, "LEAD", defsB, "Lusaka");
    const bLead = await b.db.lead.findFirstOrThrow({ where: { company: `${TAG} B lead` } });
    expect(ids).toEqual([bLead.id]);
    expect(textIds).toEqual([bLead.id]);
    const listed = await listLeads(adminB, parseLeadListParams({ q: "Lusaka" }));
    expect(listed.rows.map((r) => r.company)).toEqual([`${TAG} B lead`]);
  });

  it("deleting B's field leaves A's values alone", async () => {
    const fieldB = (await listCustomFields(adminB, "LEAD")).fields[0]!;
    expect(await deleteCustomField(adminB, fieldB.id)).toEqual({ cleared: 1 });
    const aLead = await a.db.lead.findFirstOrThrow({ where: { company: `${TAG} A lead` } });
    expect(aLead.customFields).toEqual({ region: "Lusaka" });
  });
});
