import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { reviewSuggestedLeads } from "./mutations";
import {
  countSuggested,
  getLeadReview,
  getReviewLead,
  listReviewLeads,
  searchMergeTargets,
} from "./queries";
import { parseReviewParams } from "./service";

// E13-08: the review queue on /leads, from the ticket's acceptance criteria. Managers and admins
// review every suggestion, a rep the ones that are theirs or unassigned; filters by source,
// kind, channel and confidence combine; each row carries the first evidence quote; the drawer
// has evidence, messages and enriched fields with where they came from; bulk accept and reject
// are audited one lead at a time; only the queue shows suggested and rejected leads.
const TAG = `lrq${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");

let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let other: SessionUser;
let viewer: SessionUser;
const id: Record<string, string> = {};

async function lead(
  key: string,
  data: {
    sourceKey: string;
    channel: "TENDER" | "NEWS" | "WHATSAPP" | "WEB";
    confidence: number | null;
    kind?: "NEW_BUSINESS" | "RENEWAL";
    ownerId?: string | null;
    status?: "SUGGESTED" | "REJECTED" | "NEW";
    quotes?: string[];
  },
) {
  const created = await org.db.lead.create({
    data: {
      company: `${TAG} ${key}`,
      contactName: `${key} Person`,
      status: data.status ?? "SUGGESTED",
      sourceKey: data.sourceKey,
      channel: data.channel,
      confidence: data.confidence,
      kind: data.kind ?? "NEW_BUSINESS",
      ownerId: data.ownerId ?? null,
      fitScore: 61,
      grade: "GOLD",
      createdAt: new Date(AT.getTime() + Object.keys(id).length * 60_000),
      enrichment: {
        town: { value: "Kitwe", url: "https://example.zm/about", quote: "based in Kitwe", at: AT },
        mergeSuggestions: { value: [], at: AT.toISOString() },
      },
      evidence: {
        create: (data.quotes ?? []).map((snippet, i) => ({
          url: `https://example.zm/${TAG}/${key}/${i}`,
          title: `Notice ${i}`,
          snippet,
          kind: "NOTICE",
          capturedAt: new Date(AT.getTime() + i * 1000),
        })),
      },
    },
  });
  id[key] = created.id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  manager = await org.user("manager", "MANAGER");
  rep = await org.user("rep", "REP", "t1");
  other = await org.user("other", "REP", "t1");
  viewer = await org.user("viewer", "READONLY");
  await lead("tender", {
    sourceKey: "tenders",
    channel: "TENDER",
    confidence: 75,
    quotes: ["First quote", "Second quote"],
  });
  await lead("news", { sourceKey: "news", channel: "NEWS", confidence: 45, ownerId: rep.id });
  await lead("whatsapp", {
    sourceKey: "whatsapp",
    channel: "WHATSAPP",
    confidence: 20,
    ownerId: other.id,
  });
  await lead("renewal", {
    sourceKey: "tenders",
    channel: "TENDER",
    confidence: 50,
    kind: "RENEWAL",
  });
  await lead("rejected", {
    sourceKey: "news",
    channel: "NEWS",
    confidence: 30,
    status: "REJECTED",
  });
  await lead("open", { sourceKey: "prospecting", channel: "WEB", confidence: 90, status: "NEW" });
  await org.db.leadMessage.create({
    data: {
      leadId: id.whatsapp!,
      channel: "WHATSAPP",
      direction: "IN",
      body: "Do you cover Kitwe?",
    },
  });
});

afterAll(async () => {
  await org?.remove();
  await db.$disconnect();
});

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const params = (raw: Record<string, string>) => parseReviewParams({ view: "suggested", ...raw });

describe("who reviews what", () => {
  it("shows managers and admins every suggestion, and nothing that is not suggested", async () => {
    const want = [id.tender!, id.news!, id.whatsapp!, id.renewal!].sort();
    expect(ids((await listReviewLeads(admin, params({}))).rows)).toEqual(want);
    expect(ids((await listReviewLeads(manager, params({}))).rows)).toEqual(want);
    expect(await countSuggested(manager)).toBe(4);
  });

  it("shows a rep the suggestions that are theirs or unassigned, not a teammate's", async () => {
    const rows = (await listReviewLeads(rep, params({}))).rows;
    expect(ids(rows)).toEqual([id.tender!, id.news!, id.renewal!].sort());
    expect(await countSuggested(rep)).toBe(3);
    expect(await getReviewLead(rep, id.whatsapp!)).toBeNull();
  });

  it("shows nothing to someone who cannot change leads", async () => {
    expect((await listReviewLeads(viewer, params({}))).rows).toEqual([]);
    expect(await countSuggested(viewer)).toBe(0);
  });

  it("lists the rejected ones with their reason in the rejected view only", async () => {
    await org.db.lead.update({
      where: { id: id.rejected! },
      data: { rejectedReason: "Too small" },
    });
    const out = await listReviewLeads(admin, parseReviewParams({ view: "rejected" }));
    expect(out.rows.map((r) => [r.id, r.rejectedReason])).toEqual([[id.rejected!, "Too small"]]);
  });
});

describe("rows and filters", () => {
  it("carries the source name, kind, confidence, fit grade and the first evidence quote", async () => {
    const row = (await listReviewLeads(admin, params({}))).rows.find((r) => r.id === id.tender);
    expect(row).toMatchObject({
      sourceLabel: "Tenders",
      kind: "NEW_BUSINESS",
      confidence: 75,
      grade: "GOLD",
      fitScore: 61,
      quote: "First quote",
      channel: "TENDER",
    });
  });

  it("filters by source, kind, channel and confidence, and the filters combine", async () => {
    const list = async (raw: Record<string, string>) =>
      ids((await listReviewLeads(admin, params(raw))).rows);
    expect(await list({ source: "tenders" })).toEqual([id.tender!, id.renewal!].sort());
    expect(await list({ kind: "RENEWAL" })).toEqual([id.renewal!]);
    expect(await list({ channel: "WHATSAPP,NEWS" })).toEqual([id.news!, id.whatsapp!].sort());
    expect(await list({ confidence: "HIGH" })).toEqual([id.tender!]);
    expect(await list({ confidence: "MEDIUM" })).toEqual([id.news!, id.renewal!].sort());
    expect(await list({ confidence: "LOW" })).toEqual([id.whatsapp!]);
    // AND across filters, OR within one.
    expect(await list({ source: "tenders", confidence: "MEDIUM" })).toEqual([id.renewal!]);
    expect(await list({ source: "tenders", kind: "RENEWAL", channel: "NEWS" })).toEqual([]);
    const out = await listReviewLeads(admin, params({ source: "news" }));
    expect(out.grandTotal).toBe(4);
    expect(out.sources.map((s) => s.key).sort()).toEqual(["news", "tenders", "whatsapp"]);
  });
});

describe("the drawer", () => {
  it("has the evidence, the conversation and each enriched field with where it came from", async () => {
    const review = await getLeadReview(admin, id.tender!);
    expect(review?.evidence.map((e) => e.snippet)).toEqual(["First quote", "Second quote"]);
    expect(review?.enriched).toEqual([
      {
        field: "town",
        value: "Kitwe",
        url: "https://example.zm/about",
        quote: "based in Kitwe",
        at: AT.toISOString(),
      },
    ]);
    const chat = await getLeadReview(admin, id.whatsapp!);
    expect(chat?.messages).toMatchObject([
      { direction: "IN", body: "Do you cover Kitwe?", channel: "WHATSAPP" },
    ]);
  });

  it("offers open leads to merge into, never the lead itself", async () => {
    const targets = await searchMergeTargets(admin, id.tender!, TAG);
    expect(targets.map((t) => t.id)).toContain(id.open);
    expect(targets.map((t) => t.id)).not.toContain(id.tender);
    expect(targets.map((t) => t.id)).not.toContain(id.rejected);
  });
});

describe("bulk review", () => {
  it("rejects several with one reason, each audited, and reports what it could not do", async () => {
    const out = await reviewSuggestedLeads(rep, {
      action: "reject",
      ids: [id.news!, id.whatsapp!],
      reason: "Not a fit for what we sell",
    });
    expect(out.done).toEqual([id.news!]);
    expect(out.failed.map((f) => f.id)).toEqual([id.whatsapp!]);
    const news = await org.db.lead.findUniqueOrThrow({ where: { id: id.news! } });
    expect(news).toMatchObject({
      status: "REJECTED",
      rejectedReason: "Not a fit for what we sell",
      reviewedById: rep.id,
    });
    expect(
      await org.db.auditLog.count({
        where: { entity: "Lead", entityId: id.news!, action: "UPDATE" },
      }),
    ).toBe(1);
  });

  it("asks for a reason before rejecting", async () => {
    await expect(
      reviewSuggestedLeads(admin, { action: "reject", ids: [id.tender!], reason: " " }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("accepts several: each becomes NEW, and a rep accepting a pool lead owns it", async () => {
    const out = await reviewSuggestedLeads(rep, {
      action: "accept",
      ids: [id.tender!, id.renewal!],
    });
    expect(out).toEqual({ done: [id.tender!, id.renewal!], failed: [] });
    const rows = await org.db.lead.findMany({ where: { id: { in: [id.tender!, id.renewal!] } } });
    expect(rows.every((r) => r.status === "NEW" && r.ownerId === rep.id)).toBe(true);
    expect(await countSuggested(rep)).toBe(0);
  });

  it("is refused for someone who cannot change leads", async () => {
    await expect(
      reviewSuggestedLeads(viewer, { action: "accept", ids: [id.whatsapp!] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("only the queue shows suggested and rejected leads", () => {
  it("leaves them out of the leads list, even when asked for by status", async () => {
    const asked = await listLeads(
      admin,
      parseLeadListParams({ q: TAG, status: "SUGGESTED,REJECTED" }),
    );
    expect(
      asked.rows.map((r) => r.status).filter((s) => s === "SUGGESTED" || s === "REJECTED"),
    ).toEqual([]);
  });
});
