import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import type { IntakeItem, IntakeOutcome } from "@/modules/pipeline/intake/types";
import { convertLead } from "@/modules/pipeline/mutations";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  acceptSuggestedLead,
  linkLeadIdentity,
  mergeSuggestedLead,
  rejectSuggestedLead,
  unlinkLeadIdentity,
} from "./mutations";
import { getLeadReview, listReviewLeads } from "./queries";
import { parseReviewParams } from "./service";
import { DEFAULT_STEPS } from "./steps";
import type { Steps } from "./steps/types";

// E13-03 intake v2 against a real database, one test per acceptance criterion. Builds its own
// organisation, users and accounts under a unique tag and removes them afterwards.
const TAG = `lg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");
const DAY = 86_400_000;
const PHONE = `+26097${String(Date.now()).slice(-7)}`;

let org: TestOrg;
let owner: SessionUser;
let rep: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;
let millersId: string;
let foodsId: string;
let contractId: string;

const ingest = (item: IntakeItem, now = AT, steps?: Steps) =>
  ingestLead(item, { actor: null, organisationId: org.id, now, steps });
const idOf = (out: IntakeOutcome) => ("leadId" in out ? out.leadId : "");
const lead = (id: string) => org.db.lead.findUniqueOrThrow({ where: { id } });
const evidence = (n: number, prefix = "t") =>
  Array.from({ length: n }, (_, i) => ({
    url: `https://tenders.example.zm/${TAG}/${prefix}${i}`,
    title: `Notice ${i}`,
    snippet: `Supply of fibre to ${i + 1} sites`,
    kind: "NOTICE",
  }));

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  owner = await org.user("owner", "REP");
  rep = await org.user("rep", "REP", `${TAG}-team`);
  otherRep = await org.user("other", "REP", `${TAG}-team`);
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
  millersId = (
    await org.db.account.create({
      data: {
        name: `${TAG} Chongwe Millers`,
        sector: "RETAIL",
        ownerId: owner.id,
        website: `https://www.${TAG}-millers.zm/`,
      },
    })
  ).id;
  foodsId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods Ltd`, sector: "RETAIL", ownerId: owner.id },
    })
  ).id;
  const template = await org.db.contractTemplate.create({
    data: { name: `${TAG} MSA`, body: "# MSA" },
  });
  contractId = (
    await org.db.contract.create({
      data: {
        accountId: millersId,
        templateId: template.id,
        title: `${TAG} Fibre MSA`,
        annualValue: 120_000_00,
        startDate: new Date("2026-01-01"),
        endDate: new Date("2026-12-31"),
        mergeData: {},
        status: "SIGNED",
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await db.$disconnect();
});

describe("account matching", () => {
  it("makes an unknown sender at a known account's domain a lead on that account, owned by its owner", async () => {
    const accounts = await org.db.account.count();
    const out = await ingest({
      channel: "EMAIL",
      from: `New Person <new.person@${TAG}-millers.zm>`,
      channelRef: `${TAG}-m1`,
      message: "We want more sites",
    });
    expect(out).toMatchObject({ kind: "CREATED", status: "NEW" });
    expect(await lead(idOf(out))).toMatchObject({ accountId: millersId, ownerId: owner.id });
    expect(await org.db.account.count()).toBe(accounts);
  });

  it("links a company with the same name (case, punctuation, legal suffix ignored)", async () => {
    const out = await ingest({
      channel: "WEB_FORM",
      company: `${TAG} KAFUE FOODS LIMITED`,
      contactName: "Joe Mwale",
      email: `joe.${TAG}@gmail.com`,
    });
    expect(await lead(idOf(out))).toMatchObject({
      accountId: foodsId,
      ownerId: owner.id,
      lawfulBasis: "ASKED_US",
    });
  });

  it("keeps the item's own account, contract, kind, source key and campaign", async () => {
    const out = await ingest({
      channel: "SIGNAL",
      kind: "RENEWAL",
      sourceKey: "renewals",
      campaign: "90 days",
      confidence: 60,
      accountId: millersId,
      contractId,
      evidence: [{ snippet: "Contract ends 31 Dec 2026", kind: "CONTRACT" }],
    });
    expect(out).toMatchObject({ kind: "CREATED", status: "SUGGESTED" });
    expect(await lead(idOf(out))).toMatchObject({
      kind: "RENEWAL",
      sourceKey: "renewals",
      campaign: "90 days",
      confidence: 60,
      accountId: millersId,
      contractId,
      ownerId: owner.id,
      lawfulBasis: "EXISTING_CUSTOMER",
      contactName: "Unknown contact",
      company: `${TAG} Chongwe Millers`,
    });
  });

  it("gives the E9-09 channels their source key", async () => {
    const out = await ingest({ channel: "SMS", phone: PHONE, message: `${TAG} hello` });
    expect((await lead(idOf(out))).sourceKey).toBe("sms");
  });
});

describe("Suggested or New", () => {
  it("is SUGGESTED for a review-first source even at full confidence", async () => {
    const out = await ingest({
      channel: "TENDER",
      sourceKey: "tenders",
      company: `${TAG} Luapula Water Board`,
      confidence: 100,
      evidence: evidence(1, "rf"),
    });
    expect(out).toMatchObject({ kind: "CREATED", status: "SUGGESTED" });
    expect((await lead(idOf(out))).status).toBe("SUGGESTED");
  });

  it("uses the organisation's threshold for the source, else 70", async () => {
    await org.db.leadSource.create({ data: { key: "chat-widget", threshold: 90 } });
    const under = await ingest({
      channel: "CHAT",
      sourceKey: "chat-widget",
      confidence: 85,
      email: `chat1@${TAG}-a.zm`,
    });
    const atDefault = await ingest({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      confidence: 85,
      phone: "+260966000101",
    });
    const below = await ingest({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      confidence: 50,
      phone: "+260966000102",
    });
    expect((await lead(idOf(under))).status).toBe("SUGGESTED");
    expect((await lead(idOf(atDefault))).status).toBe("NEW");
    expect((await lead(idOf(below))).status).toBe("SUGGESTED");
  });

  it("does not tell anyone about a suggested lead until it is accepted", async () => {
    const out = await ingest({
      channel: "EMAIL",
      sourceKey: "mailbox",
      from: `quiet@${TAG}-millers.zm`,
      channelRef: `${TAG}-quiet`,
    });
    const notes = await org.db.notification.count({
      where: { href: `/leads?open=${idOf(out)}` },
    });
    expect(notes).toBe(0);
  });
});

describe("evidence and messages", () => {
  it("stores evidence with url and quote, a URL once, at most 20 per lead", async () => {
    const rows = evidence(25, "cap");
    const out = await ingest({
      channel: "TENDER",
      sourceKey: "tenders",
      company: `${TAG} Mongu Polytechnic`,
      evidence: [rows[0]!, ...rows],
    });
    const stored = await org.db.leadEvidence.findMany({
      where: { leadId: idOf(out) },
      orderBy: { url: "asc" },
    });
    expect(stored).toHaveLength(20);
    expect(new Set(stored.map((e) => e.url)).size).toBe(20);
    expect(stored[0]).toMatchObject({ kind: "NOTICE", snippet: expect.stringMatching(/fibre/) });
  });

  it("stores the conversation as LeadMessage rows, a provider id once", async () => {
    const out = await ingest({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      phone: "+260966000201",
      messages: [
        { direction: "IN", body: "Hello, fibre in Kitwe?", externalId: `${TAG}-w1` },
        { direction: "OUT", body: "Yes, where exactly?", externalId: `${TAG}-w2` },
      ],
    });
    const again = await ingest({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      phone: "+260966000201",
      messages: [
        { direction: "IN", body: "Hello, fibre in Kitwe?", externalId: `${TAG}-w1` },
        { direction: "IN", body: "Nkana East", externalId: `${TAG}-w3` },
      ],
    });
    expect(again).toEqual({ kind: "MERGED", leadId: idOf(out) });
    const msgs = await org.db.leadMessage.findMany({
      where: { leadId: idOf(out) },
      orderBy: { externalId: "asc" },
    });
    expect(msgs.map((m) => [m.direction, m.body])).toEqual([
      ["IN", "Hello, fibre in Kitwe?"],
      ["OUT", "Yes, where exactly?"],
      ["IN", "Nkana East"],
    ]);
  });

  it("stores an E9-09 item's message as one inbound message", async () => {
    const out = await ingest({
      channel: "EMAIL",
      from: `msg@${TAG}-b.zm`,
      channelRef: `${TAG}-msg`,
      message: "Quote please",
    });
    const msgs = await org.db.leadMessage.findMany({ where: { leadId: idOf(out) } });
    expect(msgs).toMatchObject([{ direction: "IN", body: "Quote please", channel: "EMAIL" }]);
  });
});

describe("a second signal about the same company and kind", () => {
  const signal = (prefix: string, kind: IntakeItem["kind"] = "NEW_BUSINESS"): IntakeItem => ({
    channel: "NEWS",
    sourceKey: "news",
    kind,
    company: `${TAG} Mansa Water Trust`,
    evidence: evidence(1, prefix),
  });

  it("within 30 days joins the first and appends its evidence", async () => {
    const first = await ingest(signal("s1"));
    const second = await ingest(signal("s2"), new Date(AT.getTime() + 10 * DAY));
    expect(second).toEqual({ kind: "MERGED", leadId: idOf(first) });
    expect(await org.db.leadEvidence.count({ where: { leadId: idOf(first) } })).toBe(2);
  });

  it("of another kind, or after 30 days, is a new lead", async () => {
    const expansion = await ingest(signal("s3", "EXPANSION"));
    expect(expansion.kind).toBe("CREATED");
    const later = await ingest(signal("s4"), new Date(AT.getTime() + 45 * DAY));
    expect(later.kind).toBe("CREATED");
  });
});

describe("identities", () => {
  it("stores the person's channel ids, and a later message on any of them joins the lead", async () => {
    const psid = `${TAG}-psid`;
    const out = await ingest({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      phone: "+260966000301",
      contactName: "Grace Mwanza",
      company: `${TAG} Mwanza Hardware`,
      identities: [
        { kind: "WHATSAPP", value: "+260966000301" },
        { kind: "MESSENGER", value: psid },
      ],
    });
    const ids = await org.db.leadIdentity.findMany({ where: { leadId: idOf(out) } });
    expect(ids.map((i) => `${i.kind}:${i.value}`).sort()).toEqual([
      `MESSENGER:${psid}`,
      "PHONE:+260966000301",
      "WHATSAPP:+260966000301",
    ]);
    const later = await ingest({
      channel: "FACEBOOK",
      sourceKey: "facebook-messenger",
      identities: [{ kind: "MESSENGER", value: psid }],
      message: "Any update?",
    });
    expect(later).toEqual({ kind: "MERGED", leadId: idOf(out) });
  });

  it("lets a rep link and unlink an id by hand", async () => {
    const out = await ingest({
      channel: "EMAIL",
      from: `link@${TAG}-c.zm`,
      channelRef: `${TAG}-l`,
    });
    const id = idOf(out);
    const linked = await linkLeadIdentity(manager, id, { kind: "X", value: "@LinkCo" });
    expect(linked).toMatchObject({ kind: "X", value: "linkco" });
    expect(
      await org.db.auditLog.count({ where: { entity: "LeadIdentity", entityId: linked.id } }),
    ).toBe(1);
    const joined = await ingest({
      channel: "X",
      sourceKey: "x",
      identities: [{ kind: "X", value: "linkco" }],
      message: "DM",
    });
    expect(joined).toEqual({ kind: "MERGED", leadId: id });

    expect(await code(linkLeadIdentity(manager, id, { kind: "EMAIL", value: "nope" }))).toBe(
      "VALIDATION",
    );
    await unlinkLeadIdentity(manager, id, linked.id);
    expect(await org.db.leadIdentity.count({ where: { id: linked.id } })).toBe(0);
    expect(await code(unlinkLeadIdentity(manager, id, linked.id))).toBe("NOT_FOUND");
  });

  it("refuses to link an id another open lead holds", async () => {
    const a = await ingest({ channel: "EMAIL", from: `ida@${TAG}-d.zm`, channelRef: `${TAG}-ia` });
    const b = await ingest({ channel: "EMAIL", from: `idb@${TAG}-d.zm`, channelRef: `${TAG}-ib` });
    expect(
      await code(linkLeadIdentity(manager, idOf(b), { kind: "EMAIL", value: `ida@${TAG}-d.zm` })),
    ).toBe("CONFLICT");
    expect(await code(linkLeadIdentity(readonly, idOf(a), { kind: "X", value: "a" }))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("look-alike leads", () => {
  it("suggests a merge for the same name and company, on both leads, and merges nothing", async () => {
    const a = await ingest({
      channel: "WEB_FORM",
      company: `${TAG} Solwezi Traders`,
      contactName: "Peter Banda",
      email: `peter.${TAG}@gmail.com`,
    });
    const b = await ingest({
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      company: `${TAG} Solwezi Traders Ltd`,
      contactName: "Peter Banda",
      phone: "+260966000401",
    });
    expect(b.kind).toBe("CREATED");
    const review = await getLeadReview(manager, idOf(b));
    expect(review?.mergeSuggestions).toEqual([
      {
        leadId: idOf(a),
        reason: "SAME_NAME_AND_COMPANY",
        company: `${TAG} Solwezi Traders`,
        contactName: "Peter Banda",
      },
    ]);
    expect((await getLeadReview(manager, idOf(a)))?.mergeSuggestions[0]?.leadId).toBe(idOf(b));
    expect((await lead(idOf(a))).status).toBe("NEW");
  });

  it("suggests a merge when a message gives another lead's id", async () => {
    const a = await ingest({ channel: "EMAIL", from: `ruth@${TAG}-e.zm`, channelRef: `${TAG}-e1` });
    const b = await ingest({
      channel: "SMS",
      phone: "+260966000501",
      message: `This is Ruth, I emailed from ruth@${TAG}-e.zm last week`,
    });
    expect((await getLeadReview(manager, idOf(b)))?.mergeSuggestions).toMatchObject([
      { leadId: idOf(a), reason: "ID_IN_MESSAGE" },
    ]);
  });
});

describe("the steps", () => {
  it("runs the steps' changes into the saved lead", async () => {
    const steps: Steps = {
      ...DEFAULT_STEPS,
      score: {
        name: "score",
        timeoutMs: 1000,
        run: async () => ({ fitScore: 68, grade: "GOLD", fitFactors: { sector: 25 } }),
      },
      triage: {
        name: "triage",
        timeoutMs: 1000,
        run: async () => ({ triage: "SALES" }),
      },
    };
    const out = await ingest({ channel: "EMAIL", from: `st@${TAG}-f.zm` }, AT, steps);
    expect(await lead(idOf(out))).toMatchObject({
      triage: "SALES",
      fitScore: 68,
      grade: "GOLD",
      fitFactors: { sector: 25 },
    });
  });

  it("saves a triage rejection as REJECTED with its reason", async () => {
    const steps: Steps = {
      ...DEFAULT_STEPS,
      triage: {
        name: "triage",
        timeoutMs: 1000,
        run: async () => ({
          triage: "JOB_SEEKER",
          status: "REJECTED",
          rejectedReason: "Job seeker",
        }),
      },
    };
    const out = await ingest({ channel: "EMAIL", from: `cv@${TAG}-f.zm` }, AT, steps);
    expect(out).toMatchObject({ kind: "CREATED", status: "REJECTED" });
    expect(await lead(idOf(out))).toMatchObject({
      status: "REJECTED",
      rejectedReason: "Job seeker",
    });
  });

  it("logs and skips a step that throws or times out, and still saves the lead", async () => {
    const steps: Steps = {
      ...DEFAULT_STEPS,
      enrich: {
        name: "enrich",
        timeoutMs: 1000,
        run: async () => {
          throw new Error("site down");
        },
      },
      assign: { name: "assign", timeoutMs: 20, run: () => new Promise(() => undefined) },
    };
    const out = await ingest({ channel: "EMAIL", from: `fail@${TAG}-g.zm` }, AT, steps);
    expect(out.kind).toBe("CREATED");
    const logs = await org.db.integrationLog.findMany({
      where: { adapter: "LEADGEN", status: "STEP_SKIPPED" },
    });
    const mine = logs.filter((l) => (l.payload as { leadId?: string }).leadId === idOf(out));
    expect(mine.map((l) => (l.payload as { step: string }).step).sort()).toEqual([
      "assign",
      "enrich",
    ]);
  });
});

describe("reviewing a suggested lead", () => {
  const suggest = (company: string, owned?: string) =>
    ingest({
      channel: "TENDER",
      sourceKey: "tenders",
      company: `${TAG} ${company}`,
      evidence: evidence(1, company.replace(/\W/g, "")),
    }).then(async (o) => {
      if (owned) await org.db.lead.update({ where: { id: idOf(o) }, data: { ownerId: owned } });
      return idOf(o);
    });

  it("accepts it as NEW, recording who and when, audited; a rep accepting a pool lead owns it", async () => {
    const id = await suggest("Accept Me");
    await acceptSuggestedLead(rep, id);
    expect(await lead(id)).toMatchObject({ status: "NEW", reviewedById: rep.id, ownerId: rep.id });
    expect(
      await org.db.auditLog.count({ where: { entity: "Lead", entityId: id, action: "UPDATE" } }),
    ).toBe(1);
    expect(await code(acceptSuggestedLead(rep, id))).toBe("CONFLICT");
  });

  it("rejects it only with a reason", async () => {
    const id = await suggest("Reject Me");
    expect(await code(rejectSuggestedLead(manager, id, { reason: " " }))).toBe("VALIDATION");
    await rejectSuggestedLead(manager, id, { reason: "Outside our area" });
    expect(await lead(id)).toMatchObject({
      status: "REJECTED",
      rejectedReason: "Outside our area",
      reviewedById: manager.id,
    });
  });

  it("refuses roles and reps who may not change the lead", async () => {
    const id = await suggest("Guarded", otherRep.id);
    expect(await code(acceptSuggestedLead(readonly, id))).toBe("FORBIDDEN");
    expect(await code(acceptSuggestedLead(rep, id))).toBe("FORBIDDEN");
    expect(await code(rejectSuggestedLead(rep, id, { reason: "x" }))).toBe("FORBIDDEN");
    expect(await code(mergeSuggestedLead(readonly, id, { intoLeadId: id }))).toBe("FORBIDDEN");
  });

  it("merges it into an open lead: evidence, messages and ids move, it closes as merged", async () => {
    const from = await suggest("Merge From");
    await org.db.leadIdentity.create({ data: { kind: "X", value: `${TAG}-mf`, leadId: from } });
    await org.db.leadMessage.create({
      data: { leadId: from, channel: "TENDER", direction: "IN", body: "Notice text" },
    });
    const into = idOf(await ingest({ channel: "EMAIL", from: `into@${TAG}-h.zm` }));
    expect(await code(mergeSuggestedLead(manager, from, { intoLeadId: from }))).toBe("VALIDATION");
    await mergeSuggestedLead(manager, from, { intoLeadId: into });
    expect(await org.db.leadEvidence.count({ where: { leadId: into } })).toBe(1);
    expect(await org.db.leadMessage.count({ where: { leadId: into, body: "Notice text" } })).toBe(
      1,
    );
    expect(await org.db.leadIdentity.count({ where: { leadId: into, value: `${TAG}-mf` } })).toBe(
      1,
    );
    expect(await lead(from)).toMatchObject({ status: "REJECTED", reviewedById: manager.id });
    expect((await lead(from)).rejectedReason).toMatch(/^Merged into/);
    expect(await code(mergeSuggestedLead(manager, from, { intoLeadId: into }))).toBe("CONFLICT");
  });
});

describe("suggested and rejected leads stay out of the lists", () => {
  // E13-08: only the review queue shows suggested and rejected leads, even when asked by status.
  it("leaves them out of the leads list and its counts, even when asked for by status", async () => {
    const admin = { ...manager, role: "ADMIN" as const };
    const all = await listLeads(admin, parseLeadListParams({ q: TAG, pageSize: "100" }));
    expect(all.rows.some((r) => r.status === "SUGGESTED" || r.status === "REJECTED")).toBe(false);
    const inDb = await org.db.lead.count({
      where: { status: { notIn: ["SUGGESTED", "REJECTED"] } },
    });
    expect(all.grandTotal).toBe(inDb);
    const suggested = await listLeads(
      admin,
      parseLeadListParams({ q: TAG, status: "SUGGESTED", pageSize: "100" }),
    );
    expect(suggested.rows.some((r) => r.status === "SUGGESTED")).toBe(false);
    const queue = await listReviewLeads(admin, parseReviewParams({ view: "suggested", q: TAG }));
    expect(queue.rows.length).toBeGreaterThan(0);
    expect(queue.rows.every((r) => r.id)).toBe(true);
  });
});

describe("converting by kind", () => {
  const deal = { name: `${TAG} Renewal`, amount: "120,000", closeDate: "2027-01-31" };

  it("converts a renewal lead onto its own account without asking which", async () => {
    const out = await ingest({
      channel: "SIGNAL",
      kind: "RENEWAL",
      sourceKey: "renewals",
      confidence: 90,
      accountId: foodsId,
      contactName: "Mary Zulu",
      email: `mary.renew.${TAG}@gmail.com`,
      evidence: [{ snippet: "Contract ends 31 Dec 2026", kind: "CONTRACT" }],
    });
    const accounts = await org.db.account.count();
    const r = await convertLead(manager, idOf(out), { ...deal, accountId: "", sector: "" });
    expect(r.accountId).toBe(foodsId);
    expect(await org.db.account.count()).toBe(accounts);
    expect(await lead(idOf(out))).toMatchObject({
      status: "CONVERTED",
      convertedAccountId: foodsId,
    });
  });

  it("keeps today's flow for new business: it asks for the account or a sector", async () => {
    const out = await ingest({
      channel: "WEB_FORM",
      company: `${TAG} Brand New Co`,
      contactName: "Ben",
      email: `ben@${TAG}-new.zm`,
    });
    await org.db.lead.update({ where: { id: idOf(out) }, data: { sector: null } });
    expect(
      await code(convertLead(manager, idOf(out), { ...deal, accountId: "", sector: "" })),
    ).toBe("VALIDATION");
  });

  it("does not convert a suggested lead before it is accepted", async () => {
    const out = await ingest({
      channel: "TENDER",
      sourceKey: "tenders",
      company: `${TAG} Not Yet`,
      evidence: evidence(1, "ny"),
    });
    expect(
      await code(convertLead(manager, idOf(out), { ...deal, accountId: "", sector: "RETAIL" })),
    ).toBe("CONFLICT");
  });
});
