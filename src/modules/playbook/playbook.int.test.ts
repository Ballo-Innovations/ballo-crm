import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { searchRecords } from "@/modules/search/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  clearDiscoveryAnswer,
  createObjection,
  deleteObjection,
  saveDiscoveryAnswer,
  saveGuide,
  updateObjection,
} from "./mutations";
import { getDealDiscovery, getPlaybook, searchObjections } from "./queries";

// E15-08 against a real database: who keeps the playbook, the guide a deal shows, saving and
// unticking answers (with the timeline note), matching objections to a deal, and isolation.
const TAG = `pb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let dealId: string;
let accountId: string;

const NOW = new Date("2026-12-03T09:00:00.000Z");
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  for (const [code, name] of [
    ["FIB", `${TAG} Fibre`],
    ["VOICE", `${TAG} Voice`],
    ["CLOUD", `${TAG} Cloud`],
  ] as const) {
    await org.db.product.create({ data: { code, name, category: "Connectivity", listPrice: 1 } });
  }
  await other.db.product.create({
    data: { code: "FIB", name: "Their fibre", category: "Connectivity", listPrice: 1 },
  });
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Chipata Bank`, sector: "BANKING", ownerId: rep.id },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Branch links`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "DISCOVER",
        closeDate: new Date("2030-06-30"),
        productCodes: ["FIB", "VOICE"],
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("keeping the playbook", () => {
  it("admins and managers add objections and guides; reps and read-only users cannot", async () => {
    for (const u of [rep, readonly]) {
      expect((await caught(createObjection(u, { text: "x", answer: "y" }))).code).toBe("FORBIDDEN");
      expect(
        (await caught(saveGuide(u, { productCode: "FIB", stageKey: "DISCOVER", questions: ["q"] })))
          .code,
      ).toBe("FORBIDDEN");
    }
    const obj = await createObjection(manager, {
      text: "Your price is too high.",
      answer: "Compare the cost of downtime.",
      productCode: "FIB",
    });
    expect(obj).toMatchObject({ productCode: "FIB", sector: null });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Objection", entityId: obj.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(manager.id);

    const g = await saveGuide(admin, {
      productCode: "FIB",
      stageKey: "DISCOVER",
      questions: ["What speed do you need?", "How many sites?", ""],
    });
    expect(g).toMatchObject({ productCode: "FIB", stageKey: "DISCOVER" });
    await saveGuide(admin, {
      productCode: "VOICE",
      stageKey: "DISCOVER",
      questions: ["How many sites?", "Do calls need recording?"],
    });
    const view = await getPlaybook(readonly);
    expect(view.canEdit).toBe(false);
    expect(view.guides.map((x) => `${x.productCode}:${x.questions.length}`)).toEqual([
      "FIB:2",
      "VOICE:2",
    ]);
    expect(view.objections[0]).toMatchObject({ productName: `${TAG} Fibre` });
  });

  it("refuses a product the organisation does not sell", async () => {
    const err = await caught(
      createObjection(admin, { text: "x", answer: "y", productCode: "NOPE" }),
    );
    expect(err.fields?.productCode).toBe("Pick a product from the list.");
  });

  it("edits and deletes an objection, and an empty guide is removed", async () => {
    const o = await createObjection(admin, { text: `${TAG} temp`, answer: "temp" });
    const u = await updateObjection(admin, o.id, { text: `${TAG} temp`, answer: "changed" });
    expect(u.answer).toBe("changed");
    await deleteObjection(admin, o.id);
    expect((await caught(updateObjection(admin, o.id, { text: "a", answer: "b" }))).code).toBe(
      "NOT_FOUND",
    );
    await saveGuide(admin, { productCode: "CLOUD", stageKey: "PROPOSE", questions: ["Term?"] });
    expect(
      await saveGuide(admin, { productCode: "CLOUD", stageKey: "PROPOSE", questions: [" "] }),
    ).toBeNull();
    expect(await org.db.discoveryGuide.count({ where: { productCode: "CLOUD" } })).toBe(0);
    const deleted = await org.db.auditLog.count({
      where: { entity: "DiscoveryGuide", action: "DELETE" },
    });
    expect(deleted).toBe(1);
  });
});

describe("discovery on a deal", () => {
  it("shows the guide for the deal's products at its stage, a shared question once", async () => {
    const d = await getDealDiscovery(rep, dealId);
    expect(d.items.map((i) => i.question)).toEqual([
      "What speed do you need?",
      "How many sites?",
      "Do calls need recording?",
    ]);
    expect(d.items.every((i) => !i.answered)).toBe(true);
    expect(d).toMatchObject({ noGuide: false, closed: false, canEdit: true });
  });

  it("saves an answer on the deal, notes it on the timeline and audits it", async () => {
    const d = await getDealDiscovery(rep, dealId);
    const q = d.items[0]!;
    await saveDiscoveryAnswer(
      rep,
      dealId,
      { question: q.question, answer: "1 Gbps at head office", guideId: q.guideId },
      { now: NOW },
    );
    const after = await getDealDiscovery(rep, dealId);
    expect(after.items[0]).toMatchObject({
      answered: true,
      answer: "1 Gbps at head office",
      answeredAt: NOW.toISOString(),
    });
    expect(after.items[0]!.answeredBy).toBeTruthy();
    const note = await org.db.engagementEvent.findFirst({
      where: { opportunityId: dealId, title: `Discovery: ${q.question}` },
    });
    expect(note).toMatchObject({
      type: "NOTE",
      body: "1 Gbps at head office",
      createdById: rep.id,
    });
    const deal = await org.db.opportunity.findUniqueOrThrow({ where: { id: dealId } });
    expect(deal.lastActivityAt.toISOString()).toBe(NOW.toISOString());

    // Changing the answer keeps one answer row and audits an update.
    await saveDiscoveryAnswer(rep, dealId, { question: q.question, answer: "2 Gbps" });
    expect(await org.db.discoveryAnswer.count({ where: { opportunityId: dealId } })).toBe(1);
    const audits = await org.db.auditLog.findMany({
      where: { entity: "DiscoveryAnswer" },
      select: { action: true },
      orderBy: { createdAt: "asc" },
    });
    expect(audits.map((a) => a.action)).toEqual(["CREATE", "UPDATE"]);
  });

  it("only the owner or a manager answers; read-only users only read", async () => {
    const q = { question: "How many sites?", answer: "Four" };
    expect((await caught(saveDiscoveryAnswer(readonly, dealId, q))).code).toBe("FORBIDDEN");
    expect((await caught(saveDiscoveryAnswer(rep2, dealId, q))).code).toMatch(
      /FORBIDDEN|NOT_FOUND/,
    );
    await saveDiscoveryAnswer(manager, dealId, q);
    expect((await getDealDiscovery(readonly, dealId)).canEdit).toBe(false);
  });

  it("unticking removes the answer; an answer outside today's guide stays listed", async () => {
    await clearDiscoveryAnswer(rep, dealId, "How many sites?");
    let d = await getDealDiscovery(rep, dealId);
    expect(d.items.find((i) => i.question === "How many sites?")?.answered).toBe(false);
    // The deal moves on: the Discover guide no longer applies, its answer is still shown.
    await org.db.opportunity.update({ where: { id: dealId }, data: { stage: "PROPOSE" } });
    d = await getDealDiscovery(rep, dealId);
    expect(d.items.map((i) => i.question)).toEqual(["What speed do you need?"]);
    expect(d.noGuide).toBe(true);
    await org.db.opportunity.update({ where: { id: dealId }, data: { stage: "DISCOVER" } });
  });

  it("a deal with no products, or closed, has an honest empty state", async () => {
    const bare = await org.db.opportunity.create({
      data: {
        name: `${TAG} Bare`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "QUALIFY",
        closeDate: new Date("2030-06-30"),
      },
    });
    expect(await getDealDiscovery(rep, bare.id)).toMatchObject({
      items: [],
      hasProducts: false,
      noGuide: false,
    });
    await org.db.opportunity.update({ where: { id: bare.id }, data: { stage: "CLOSED_LOST" } });
    expect(await getDealDiscovery(rep, bare.id)).toMatchObject({ items: [], closed: true });
  });
});

describe("objections on a deal", () => {
  it("offers only those that fit the deal's products and sector, most specific first", async () => {
    await createObjection(admin, {
      text: "Head office decides, not us.",
      answer: "Let us help you make the case.",
      sector: "BANKING",
    });
    await createObjection(admin, {
      text: "Data must stay in Zambia.",
      answer: "It does.",
      productCode: "CLOUD",
    });
    await createObjection(admin, {
      text: "We already have a provider.",
      answer: "When does it end?",
    });
    const hits = await searchObjections(rep, { query: "", opportunityId: dealId });
    expect(hits.map((h) => h.text)).toEqual([
      "Your price is too high.",
      "Head office decides, not us.",
      "We already have a provider.",
    ]);
    expect(
      (await searchObjections(rep, { query: "downtime", opportunityId: dealId })).map(
        (h) => h.text,
      ),
    ).toEqual(["Your price is too high."]);
    // Without a deal (the palette, a contact's composer) every objection is searchable.
    expect((await searchObjections(rep, { query: "zambia" })).map((h) => h.text)).toEqual([
      "Data must stay in Zambia.",
    ]);
  });

  it("the palette finds objections by their words or their answer", async () => {
    const r = await searchRecords(rep, "downtime");
    expect(r.find((x) => x.group === "Objections")).toMatchObject({
      title: "Your price is too high.",
    });
  });
});

describe("isolation", () => {
  it("another organisation cannot see, change or be matched against this playbook", async () => {
    const theirs = await getPlaybook(outsider);
    expect(theirs.objections).toEqual([]);
    expect(theirs.guides).toEqual([]);
    expect(await searchObjections(outsider, { query: "price" })).toEqual([]);
    expect((await searchRecords(outsider, "downtime")).some((r) => r.group === "Objections")).toBe(
      false,
    );
    expect((await caught(getDealDiscovery(outsider, dealId))).code).toBe("NOT_FOUND");
    expect(
      (await caught(saveDiscoveryAnswer(outsider, dealId, { question: "x", answer: "y" }))).code,
    ).toBe("NOT_FOUND");
    const [mine] = (await getPlaybook(admin)).objections;
    expect(
      (await caught(updateObjection(outsider, mine!.id, { text: "a", answer: "b" }))).code,
    ).toBe("NOT_FOUND");
    expect((await caught(deleteObjection(outsider, mine!.id))).code).toBe("NOT_FOUND");
    // Their own guide for the same product code is theirs alone.
    await saveGuide(outsider, { productCode: "FIB", stageKey: "DISCOVER", questions: ["Theirs?"] });
    const d = await getDealDiscovery(rep, dealId);
    expect(d.items.map((i) => i.question)).not.toContain("Theirs?");
  });
});
