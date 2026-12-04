import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { searchRecords } from "@/modules/search/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { saveKnowledge } from "./mutations";
import { getSheet, listSheets, searchKnowledge } from "./queries";

// E15-02 against a real database: who writes and reads sheets, the audit, and isolation.
const TAG = `kb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;

const NOW = new Date("2026-12-03T09:00:00.000Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const sheet = {
  summary: "An uncontended fibre line to the building.",
  audience: "Banks and hospitals.",
  benefits: ["Symmetrical speed", "No data cap"],
  specs: [{ name: "Speeds", value: "10 Mbps to 10 Gbps" }],
  sla: "99.9% a month.",
  prerequisites: "A site survey.",
  availability: "Lusaka and Kitwe.",
  faqs: [
    { question: "How long does installation take?", answer: "15 to 30 working days." },
    { question: "Is there a data cap?", answer: "No." },
  ],
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  for (const [code, name] of [
    ["FIB", `${TAG} Dedicated Fibre`],
    ["VOICE", `${TAG} SIP Voice`],
  ] as const) {
    await org.db.product.create({ data: { code, name, category: "Connectivity", listPrice: 1 } });
  }
  await other.db.product.create({
    data: { code: "FIB", name: "Their fibre", category: "Connectivity", listPrice: 1 },
  });
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("product sheets", () => {
  it("a product nobody has written is Not written yet, with nothing invented", async () => {
    const s = await getSheet(rep, "VOICE");
    expect(s).toMatchObject({
      summary: "",
      benefits: [],
      faqs: [],
      updatedAt: null,
      updatedBy: null,
    });
    expect(s?.completeness).toMatchObject({ done: 0, total: 8 });
  });

  it("only admins and managers write; reps and read-only users cannot", async () => {
    for (const u of [rep, readonly]) {
      expect((await caught(saveKnowledge(u, "FIB", sheet, { now: NOW }))).code).toBe("FORBIDDEN");
    }
    await saveKnowledge(manager, "FIB", sheet, { now: NOW });
    const s = await getSheet(rep, "FIB");
    expect(s?.completeness.done).toBe(8);
    expect(s?.faqs.map((f) => f.question)).toEqual([
      "How long does installation take?",
      "Is there a data cap?",
    ]);
    expect(s?.updatedBy).toBe(manager.name);
    expect(s?.updatedAt).toBe(NOW.toISOString());
  });

  it("every change is audited, and an edit replaces the questions", async () => {
    await saveKnowledge(admin, "FIB", { ...sheet, faqs: [sheet.faqs[1]!], sla: "" }, { now: NOW });
    const s = await getSheet(readonly, "FIB");
    expect(s?.faqs).toHaveLength(1);
    expect(s?.sla).toBe("");
    expect(s?.completeness.missing).toEqual(["Service level"]);
    expect(s?.updatedBy).toBe(admin.name);
    expect(await org.db.productFaq.count({ where: { productCode: "FIB" } })).toBe(1);
    expect(
      await org.db.auditLog.count({
        where: { entity: "Product", entityId: "FIB", action: "UPDATE" },
      }),
    ).toBe(2);
  });

  it("refuses an unknown product and a half-written question", async () => {
    expect((await caught(saveKnowledge(admin, "NOPE", sheet))).code).toBe("NOT_FOUND");
    const e = await caught(
      saveKnowledge(admin, "FIB", { faqs: [{ question: "Why?", answer: "" }] }),
    );
    expect(e.fields?.["faqs.0.answer"]).toBe("Write the answer.");
  });

  it("everyone can search across the sheets, best match first", async () => {
    const hits = await searchKnowledge(rep, "data cap");
    expect(hits.map((h) => h.code)).toEqual(["FIB"]);
    const view = await listSheets(rep);
    expect(view.canEdit).toBe(false);
    expect((await listSheets(manager)).canEdit).toBe(true);
  });

  it("the command palette finds a sheet by name", async () => {
    const r = await searchRecords(rep, `${TAG} SIP`);
    expect(r.find((x) => x.group === "Products")).toMatchObject({
      title: `${TAG} SIP Voice`,
      href: "/products?open=VOICE",
    });
  });
});

describe("product sheets across organisations", () => {
  it("another organisation cannot read, write or find this one's sheets", async () => {
    expect((await getSheet(outsider, "FIB"))?.name).toBe("Their fibre");
    expect((await getSheet(outsider, "FIB"))?.summary).toBe("");
    expect(await searchKnowledge(outsider, "data cap")).toEqual([]);
    expect(await getSheet(outsider, "VOICE")).toBeNull();
    expect((await caught(saveKnowledge(outsider, "VOICE", sheet))).code).toBe("NOT_FOUND");
    await saveKnowledge(outsider, "FIB", { summary: "Theirs" });
    expect((await getSheet(admin, "FIB"))?.summary).toBe(sheet.summary);
    expect(await other.db.productFaq.count()).toBe(0);
    expect((await searchRecords(outsider, TAG)).some((r) => r.group === "Products")).toBe(false);
  });
});
