import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { campaignAudience } from "@/modules/campaigns/queries";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { draftBriefMessage, getMemberBrief } from "./briefs";

// Role briefs: what to say to each member of a deal's buying committee, proof material tagged for
// their role first, a message worded by a fake Brutus and checked, and account-based campaign
// plays that reach the people holding a role on strategic deals.
const TAG = `rb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
let org: TestOrg;
let other: TestOrg;
let owner: SessionUser;
let otherRep: SessionUser;
let outsider: SessionUser;
let ruthMember = "";
let peterMember = "";
let ruthId = "";

const brutus =
  (text: string): Transport =>
  async () => ({
    status: 200,
    body: { success: true, data: { text }, metadata: { model: "fake" } },
  });

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  owner = await org.user("owner", "REP", `${TAG}-a`);
  otherRep = await org.user("other", "REP", `${TAG}-b`);
  outsider = await other.user("mgr", "MANAGER");
  const stage = (
    await org.db.pipelineStage.findFirstOrThrow({
      where: { key: { notIn: [WON_STAGE, LOST_STAGE] } },
      orderBy: { order: "asc" },
    })
  ).key;
  await org.db.product.create({
    data: { code: `${TAG}C`.slice(0, 20), name: "Colocation", category: "DC", listPrice: 1 },
  });
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", tier: "TIER1", ownerId: owner.id },
  });
  const small = await org.db.account.create({
    data: { name: `${TAG} Small Co`, sector: "RETAIL", tier: "TIER3", ownerId: owner.id },
  });
  const opp = await org.db.opportunity.create({
    data: {
      accountId: account.id,
      name: `${TAG} Racks`,
      amount: 100_000_00,
      stage,
      productCodes: [`${TAG}C`.slice(0, 20)],
      ownerId: owner.id,
      closeDate: new Date("2027-01-31"),
    },
  });
  const smallOpp = await org.db.opportunity.create({
    data: {
      accountId: small.id,
      name: `${TAG} Small deal`,
      amount: 1_000_00,
      stage,
      ownerId: owner.id,
      closeDate: new Date("2027-01-31"),
    },
  });
  const ruth = await org.db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Ruth",
      lastName: TAG,
      title: "CFO",
      email: `ruth.${TAG}@example.test`,
      stance: "SKEPTIC",
    },
  });
  ruthId = ruth.id;
  const peter = await org.db.contact.create({
    data: { accountId: account.id, firstName: "Peter", lastName: TAG, phone: "+260970000001" },
  });
  const sam = await org.db.contact.create({
    data: {
      accountId: small.id,
      firstName: "Sam",
      lastName: TAG,
      email: `sam.${TAG}@example.test`,
    },
  });
  ruthMember = (
    await org.db.committeeMember.create({
      data: { opportunityId: opp.id, contactId: ruth.id, role: "ECONOMIC_BUYER", engaged: false },
    })
  ).id;
  peterMember = (
    await org.db.committeeMember.create({
      data: { opportunityId: opp.id, contactId: peter.id, role: "CHAMPION", engaged: true },
    })
  ).id;
  await org.db.committeeMember.create({
    data: { opportunityId: smallOpp.id, contactId: sam.id, role: "ECONOMIC_BUYER" },
  });
  const asset = (
    title: string,
    kind: "CASE_STUDY" | "DATASHEET",
    roles: ("ECONOMIC_BUYER" | "TECHNICAL_BUYER")[],
  ) =>
    org.db.salesAsset.create({
      data: { title, kind, roles, storageKey: `k/${title}`, size: 1, mime: "application/pdf" },
    });
  await asset(`${TAG} Specs`, "DATASHEET", ["TECHNICAL_BUYER"]);
  await asset(`${TAG} Anyone`, "DATASHEET", []);
  await asset(`${TAG} ROI story`, "CASE_STUDY", ["ECONOMIC_BUYER"]);
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("getMemberBrief", () => {
  it("briefs an economic buyer: the role's focus, their doubts first, a meeting first", async () => {
    const b = await getMemberBrief(owner, ruthMember);
    expect(b).toMatchObject({ firstName: "Ruth", role: "ECONOMIC_BUYER", canSend: true });
    expect(b.focus).toMatch(/Return on the spend/);
    expect(b.points[0]).toMatch(/^Ruth is sceptical/);
    expect(b.points).toContain(`Tie it to what ${TAG} Kafue Foods is buying: Colocation.`);
    expect(b.nextStep).toMatch(/^Ruth is not engaged yet, so start with a first conversation/);
  });

  it("suggests material written for the role first, and none written for another role", async () => {
    const b = await getMemberBrief(owner, ruthMember);
    expect(b.materials.map((m) => m.title)).toEqual([`${TAG} ROI story`, `${TAG} Anyone`]);
    expect(b.materials[0]!.forRole).toBe(true);
  });

  it("asks the champion to introduce the key roles still missing, in the org's words", async () => {
    const b = await getMemberBrief(owner, peterMember);
    expect(b.nextStep).toMatch(/^An introduction to the people still missing: /);
    expect(b.nextStep).not.toMatch(/not engaged yet/);
  });

  it("is hidden from people who cannot see the deal, and from other organisations", async () => {
    expect((await caught(getMemberBrief(otherRep, ruthMember))).code).toBe("NOT_FOUND");
    expect((await caught(getMemberBrief(outsider, ruthMember))).code).toBe("NOT_FOUND");
  });
});

describe("draftBriefMessage", () => {
  it("keeps Brutus's wording when it sticks to the brief", async () => {
    const d = await draftBriefMessage(
      owner,
      ruthMember,
      {},
      {
        env,
        transport: brutus(
          "Hello Ruth, I would like to agree the business case for the racks with you. Could we meet?",
        ),
        warn: () => {},
      },
    );
    expect(d.source).toBe("ai");
    expect(d.text).toMatch(/business case/);
  });

  it("falls back to the template message when Brutus adds a number", async () => {
    const d = await draftBriefMessage(
      owner,
      ruthMember,
      { regenerate: true },
      { env, transport: brutus("Hello Ruth, you will save 40% in year one."), warn: () => {} },
    );
    expect(d.source).toBe("template");
    expect(d.text).toMatch(/^Hello Ruth,/);
  });

  it("names the picked material in the template message", async () => {
    const b = await getMemberBrief(owner, ruthMember);
    const d = await draftBriefMessage(
      owner,
      ruthMember,
      { materialId: b.materials[0]!.id },
      {
        env: { url: undefined, apiKey: undefined },
        warn: () => {},
      },
    );
    expect(d.source).toBe("template");
    expect(d.text).toContain(`"${TAG} ROI story"`);
  });
});

describe("account-based campaign plays", () => {
  it("reach the role's holders on open deals at Tier 1 and Tier 2 accounts, with the deal", async () => {
    const people = await campaignAudience(owner, "abm_economic_buyers", "email");
    const mine = people.filter((p) => p.name.endsWith(TAG));
    expect(mine.map((p) => p.id)).toEqual([ruthId]);
    expect(mine[0]!.fields).toMatchObject({ deal_name: `${TAG} Racks` });
  });

  it("reach nobody for a rep who cannot see the deals", async () => {
    const people = await campaignAudience(otherRep, "abm_economic_buyers", "email");
    expect(people.filter((p) => p.name.endsWith(TAG))).toEqual([]);
  });
});
