import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { recordGap } from "@/modules/answers/mutations";
import { setCompetitorActive, setDealCompetitors } from "@/modules/competitors/mutations";
import { sendMaterial } from "@/modules/materials/mutations";
import { saveDiscoveryAnswer } from "@/modules/playbook/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { answerGap, createBattlecardOnDeal } from "./mutations";
import { getBattlecard, getDealKit, getKitLibrary } from "./queries";

// The sales kit (page review, 16 Dec 2026, option C) against a real database: a deal's Sales
// kit tab (battlecards, discovery questions, fitting answers, materials and who may do what),
// a battlecard written from a deal, competitors switched off, the Kit library with its
// coverage counts and unanswered questions, and isolation between organisations.
const TAG = `sk${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let marketing: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId: string;
let dealId: string;
let ruthId: string;
let peterId: string;
let kafueId: string;
let zambeziId: string;
let oldId: string;
let fitAssetId: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const QUESTIONS = ["Who signs off the budget?", "Which branches need links first?"];

async function closedDeal(name: string, stage: "CLOSED_WON" | "CLOSED_LOST", lostReason?: string) {
  const id = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} ${name}`,
        accountId,
        ownerId: rep.id,
        amount: 500_000,
        stage,
        lostReason: lostReason ?? null,
        closeDate: new Date(Date.now() - 30 * 86_400_000),
      },
      select: { id: true },
    })
  ).id;
  await org.db.opportunityCompetitor.create({ data: { opportunityId: id, competitorId: kafueId } });
}

async function switchCompetitors(on: boolean) {
  await db.organisation.update({
    where: { id: org.id },
    data: { disabledFeatures: on ? [] : ["competitors"] },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  marketing = await org.user("mkt", "MARKETING");
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  for (const [code, name] of [
    ["FIB", "Fibre"],
    ["CLOUD", "Cloud"],
  ]) {
    await org.db.product.create({ data: { code: code!, name: name!, category: "Net", listPrice: 1 } });
  }
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Chipata Bank`, sector: "BANKING", ownerId: rep.id },
    })
  ).id;
  ruthId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Ruth", lastName: "Phiri", email: "ruth@chipata.example" },
    })
  ).id;
  peterId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Peter", lastName: "Banda", phone: "+260971000333" },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Branch links`,
        accountId,
        ownerId: rep.id,
        amount: 2_000_000,
        stage: "PROPOSE",
        closeDate: new Date("2030-06-30"),
        productCodes: ["FIB"],
      },
    })
  ).id;
  await org.db.committeeMember.create({
    data: { opportunityId: dealId, contactId: ruthId, role: "ECONOMIC_BUYER" },
  });
  kafueId = (await org.db.competitor.create({ data: { name: "Kafue Wireless", strengths: "Cheap" } }))
    .id;
  zambeziId = (await org.db.competitor.create({ data: { name: "Zambezi Datacom" } })).id;
  oldId = (await org.db.competitor.create({ data: { name: "Old Co", active: false } })).id;
  await closedDeal("Won against Kafue", "CLOSED_WON");
  await closedDeal("Lost to Kafue", "CLOSED_LOST", "Price");
  await org.db.discoveryGuide.create({
    data: { productCode: "FIB", stageKey: "PROPOSE", questions: QUESTIONS },
  });
  await org.db.discoveryGuide.create({
    data: { productCode: "CLOUD", stageKey: "PROPOSE", questions: ["How much storage?"] },
  });
  for (const [text, productCode, sector] of [
    ["Too dear for a bank", "FIB", "BANKING"],
    ["Fibre is too slow to install", "FIB", null],
    ["Banks need two links", null, "BANKING"],
    ["We are happy with what we have", null, null],
    ["Cloud is not safe", "CLOUD", null],
    ["Mines are too far out", null, "MINING"],
  ] as const) {
    await org.db.objection.create({ data: { text, answer: `Answer to: ${text}`, productCode, sector } });
  }
  const asset = (
    title: string,
    data: { sector?: string; productCodes?: string[]; roles?: ("ECONOMIC_BUYER" | "USER")[] },
  ) =>
    org.db.salesAsset.create({
      data: {
        title,
        kind: "CASE_STUDY",
        sector: data.sector ?? null,
        productCodes: data.productCodes ?? [],
        roles: data.roles ?? [],
        storageKey: `test/${TAG}/${title}`,
        size: 100,
        mime: "application/pdf",
      },
      select: { id: true },
    });
  fitAssetId = (
    await asset("Bank fibre for finance", {
      sector: "BANKING",
      productCodes: ["FIB"],
      roles: ["ECONOMIC_BUYER"],
    })
  ).id;
  await asset("Company profile", {});
  await asset("Cloud datasheet", { productCodes: ["CLOUD"] });
  const retired = await asset("Old brochure", {});
  await org.db.salesAsset.update({ where: { id: retired.id }, data: { retiredAt: new Date() } });
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("a deal's Sales kit tab", () => {
  it("holds the battlecard of each competitor named on it, with our record against them", async () => {
    await setDealCompetitors(rep, dealId, { competitorIds: [kafueId] });
    const kit = await getDealKit(rep, dealId);
    expect(kit.deal).toMatchObject({
      id: dealId,
      accountName: `${TAG} Chipata Bank`,
      stage: "PROPOSE",
      closed: false,
      sector: "BANKING",
      products: [{ code: "FIB", name: "Fibre" }],
    });
    expect(kit.competitors?.named.map((c) => c.name)).toEqual(["Kafue Wireless"]);
    expect(kit.competitors?.named[0]).toMatchObject({
      strengths: "Cheap",
      record: { met: 2, won: 1, topLossReason: { reason: "Price", count: 1 } },
    });
    // A retired competitor is not offered for naming.
    expect(kit.competitors?.options.map((c) => c.name)).toEqual(["Zambezi Datacom"]);
  });

  it("lists the discovery questions for its products at its stage", async () => {
    const kit = await getDealKit(rep, dealId);
    expect(kit.discovery.items.map((i) => i.question)).toEqual(QUESTIONS);
    expect(kit.discovery.items.every((i) => !i.answered)).toBe(true);
  });

  it("saves an answer to a question on the deal, noted on its timeline", async () => {
    await saveDiscoveryAnswer(rep, dealId, {
      question: QUESTIONS[0],
      answer: "The finance director, Ruth",
    });
    const kit = await getDealKit(rep, dealId);
    expect(kit.discovery.items[0]).toMatchObject({
      answered: true,
      answer: "The finance director, Ruth",
    });
    const note = await org.db.engagementEvent.findFirst({
      where: { opportunityId: dealId, type: "NOTE", title: `Discovery: ${QUESTIONS[0]}` },
    });
    expect(note).not.toBeNull();
  });

  it("lists only the answers that fit its products and sector, most specific first", async () => {
    const kit = await getDealKit(rep, dealId);
    expect(kit.answers.map((a) => a.text)).toEqual([
      "Too dear for a bank",
      "Fibre is too slow to install",
      "Banks need two links",
      "We are happy with what we have",
    ]);
  });

  it("offers the materials that fit, closest first, saying why, and never a retired one", async () => {
    const kit = await getDealKit(rep, dealId);
    expect(kit.materials.map((m) => m.title)).toEqual(["Bank fibre for finance", "Company profile"]);
    expect(kit.materials[0]!.fit).toEqual({
      sector: true,
      products: ["FIB"],
      roles: ["ECONOMIC_BUYER"],
      any: false,
    });
    expect(kit.materials[1]!.fit.any).toBe(true);
    // The buying committee comes first among the people to send to.
    expect(kit.contacts.map((c) => [c.id, c.role])).toEqual([
      [ruthId, "ECONOMIC_BUYER"],
      [peterId, null],
    ]);
  });

  it("sends a material as a tracked link logged on the deal", async () => {
    const sent = await sendMaterial(rep, fitAssetId, dealId, { channel: "LINK" });
    const code = sent.link.split("/m/")[1]!;
    const link = await org.db.trackedLink.findUnique({ where: { code } });
    expect(link).toMatchObject({ assetId: fitAssetId, opportunityId: dealId });
    const kit = await getDealKit(rep, dealId);
    expect(kit.materials.find((m) => m.id === fitAssetId)?.sentCount).toBe(1);
  });

  it("says who may change what: the deal's owner works it, managers keep the kit", async () => {
    expect((await getDealKit(rep, dealId)).can).toEqual({
      editDeal: true,
      editBattlecards: false,
      editPlaybook: false,
      editMaterials: false,
    });
    expect((await getDealKit(manager, dealId)).can).toEqual({
      editDeal: true,
      editBattlecards: true,
      editPlaybook: true,
      editMaterials: true,
    });
    expect((await getDealKit(marketing, dealId)).can).toMatchObject({
      editDeal: false,
      editPlaybook: false,
      editMaterials: true,
    });
    expect((await getDealKit(readonly, dealId)).can.editDeal).toBe(false);
  });

  it("is not found for a deal the user cannot see", async () => {
    expect((await caught(getDealKit(rep2, dealId))).code).toBe("NOT_FOUND");
    expect((await caught(getDealKit(outsider, dealId))).code).toBe("NOT_FOUND");
  });
});

describe("a battlecard written from a deal", () => {
  it("is added to the list and named on the deal at once, audited", async () => {
    const created = await createBattlecardOnDeal(manager, dealId, {
      name: "Lunsemfwa Telecom",
      positioning: "Show the uptime report.",
    });
    const kit = await getDealKit(manager, dealId);
    expect(kit.competitors?.named.map((c) => c.name).sort()).toEqual([
      "Kafue Wireless",
      "Lunsemfwa Telecom",
    ]);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Competitor", entityId: created.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(manager.id);
    const deal = await org.db.opportunity.findUniqueOrThrow({
      where: { id: dealId },
      select: { competitorPresent: true },
    });
    expect(deal.competitorPresent).toBe(true);
  });

  it("refuses reps and a name already on the list", async () => {
    expect((await caught(createBattlecardOnDeal(rep, dealId, { name: "Nope" }))).code).toBe(
      "FORBIDDEN",
    );
    const err = await caught(createBattlecardOnDeal(admin, dealId, { name: "Zambezi Datacom" }));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.name).toBe("There is already a competitor called Zambezi Datacom.");
  });
});

describe("the full battlecard", () => {
  it("shows the card, our record and the open deals that name it", async () => {
    const view = await getBattlecard(rep, kafueId);
    expect(view.card).toMatchObject({ name: "Kafue Wireless", record: { met: 2, won: 1 } });
    expect(view.openDeals.map((d) => d.id)).toEqual([dealId]);
    expect(view.openDeals[0]).toMatchObject({ accountName: `${TAG} Chipata Bank`, stage: "PROPOSE" });
  });
});

describe("with competitors switched off", () => {
  it("leaves battlecards out of the deal and the library; the rest of the kit still works", async () => {
    await switchCompetitors(false);
    try {
      const kit = await getDealKit(rep, dealId);
      expect(kit.competitors).toBeNull();
      expect(kit.discovery.items).toHaveLength(2);
      expect(kit.answers).toHaveLength(4);
      expect(kit.materials).toHaveLength(2);
      expect((await getDealKit(manager, dealId)).can.editBattlecards).toBe(false);

      const library = await getKitLibrary(manager);
      expect(library.competitorsOn).toBe(false);
      expect(library.battlecards).toEqual([]);
      expect(library.can.editBattlecards).toBe(false);
      expect(library.objections).toHaveLength(6);

      expect((await caught(getBattlecard(manager, kafueId))).code).toBe("NOT_FOUND");
      expect(
        (await caught(createBattlecardOnDeal(manager, dealId, { name: "Another one" }))).code,
      ).toBe("NOT_FOUND");
    } finally {
      await switchCompetitors(true);
    }
  });
});

describe("the Kit library", () => {
  it("holds the whole kit, with every battlecard and our record against each", async () => {
    await setCompetitorActive(admin, zambeziId, true);
    const library = await getKitLibrary(manager);
    expect(library.competitorsOn).toBe(true);
    expect(library.battlecards.map((c) => c.name)).toEqual([
      "Kafue Wireless",
      "Lunsemfwa Telecom",
      "Zambezi Datacom",
      "Old Co",
    ]);
    expect(library.battlecards.find((c) => c.id === oldId)?.active).toBe(false);
    expect(library.battlecards[0]).toMatchObject({ openDeals: 1, record: { met: 2, won: 1 } });
    expect(library.objections).toHaveLength(6);
    expect(library.guides.map((g) => g.productCode).sort()).toEqual(["CLOUD", "FIB"]);
    expect(library.materials).toHaveLength(4);
    expect(library.products.map((p) => p.code)).toEqual(["CLOUD", "FIB"]);
  });

  it("counts the open deals the coverage grid shows", async () => {
    const library = await getKitLibrary(manager);
    expect(library.openDeals).toEqual({
      total: 1,
      byProduct: { FIB: 1 },
      bySector: { BANKING: 1 },
    });
  });

  it("lets admins and managers change it all, marketing the materials, others read it", async () => {
    expect((await getKitLibrary(admin)).can).toEqual({
      editBattlecards: true,
      editPlaybook: true,
      editMaterials: true,
      answerGaps: true,
    });
    expect((await getKitLibrary(marketing)).can).toEqual({
      editBattlecards: false,
      editPlaybook: false,
      editMaterials: true,
      answerGaps: false,
    });
    const forRep = await getKitLibrary(rep);
    expect(forRep.can).toEqual({
      editBattlecards: false,
      editPlaybook: false,
      editMaterials: false,
      answerGaps: false,
    });
    expect(forRep.objections).toHaveLength(6);
  });
});

describe("questions the kit could not answer", () => {
  const question = `${TAG} Do you have a branch in Mongu?`;

  it("shows them to the people who close them, with who asked", async () => {
    await recordGap(
      { organisationId: org.id, askedById: rep.id, channel: "chat" },
      question,
      "FIB",
    );
    const gaps = (await getKitLibrary(manager)).gaps;
    expect(gaps.find((g) => g.question === question)).toMatchObject({
      channel: "chat",
      askedBy: rep.name,
      productCode: "FIB",
      timesAsked: 1,
    });
    expect((await getKitLibrary(rep)).gaps).toEqual([]);
    expect((await getKitLibrary(marketing)).gaps).toEqual([]);
  });

  it("writing the answer adds it to the playbook and closes the question", async () => {
    const gap = (await getKitLibrary(manager)).gaps.find((g) => g.question === question)!;
    for (const u of [rep, marketing]) {
      expect(
        (
          await caught(
            answerGap(u, { gapId: gap.id, objection: { text: question, answer: "Not yet." } }),
          )
        ).code,
      ).toBe("FORBIDDEN");
    }
    const saved = await answerGap(manager, {
      gapId: gap.id,
      objection: { text: question, answer: "Not yet: Kaoma is the nearest.", productCode: "FIB" },
    });
    expect(saved).toMatchObject({ text: question, productCode: "FIB" });
    const library = await getKitLibrary(manager);
    expect(library.gaps.find((g) => g.id === gap.id)).toBeUndefined();
    expect(library.objections.map((o) => o.text)).toContain(question);
    const row = await org.db.knowledgeGap.findUniqueOrThrow({ where: { id: gap.id } });
    expect(row.resolvedById).toBe(manager.id);
  });

  it("checks the answer like any other", async () => {
    await recordGap({ organisationId: org.id, askedById: rep.id, channel: "draft" }, "Empty?", null);
    const gap = (await getKitLibrary(admin)).gaps.find((g) => g.question === "Empty?")!;
    const err = await caught(answerGap(admin, { gapId: gap.id, objection: { text: "Empty?", answer: "" } }));
    expect(err.code).toBe("VALIDATION");
    expect((await getKitLibrary(admin)).gaps.map((g) => g.id)).toContain(gap.id);
  });
});

describe("isolation between organisations", () => {
  it("never shows or changes another organisation's kit", async () => {
    const theirs = await getKitLibrary(outsider);
    expect(theirs.battlecards).toEqual([]);
    expect(theirs.objections).toEqual([]);
    expect(theirs.materials).toEqual([]);
    expect(theirs.gaps).toEqual([]);
    expect(theirs.openDeals.total).toBe(0);
    expect((await caught(getBattlecard(outsider, kafueId))).code).toBe("NOT_FOUND");
    expect(
      (await caught(createBattlecardOnDeal(outsider, dealId, { name: "Sneaky" }))).code,
    ).toBe("NOT_FOUND");
    await recordGap({ organisationId: org.id, askedById: rep.id, channel: "chat" }, "Ours?", null);
    const ours = (await getKitLibrary(admin)).gaps.find((g) => g.question === "Ours?")!;
    expect(
      (await caught(answerGap(outsider, { gapId: ours.id, objection: { text: "x", answer: "y" } })))
        .code,
    ).toBe("NOT_FOUND");
  });
});
