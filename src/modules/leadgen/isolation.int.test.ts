import { createHmac } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { listRenewals } from "@/modules/contracts/queries";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { createRateLimiter } from "@/modules/pipeline/intake/service";
import type { IntakeItem, IntakeOutcome } from "@/modules/pipeline/intake/types";
import type { ConversationDeps } from "@/modules/integrations/conversation";
import { sealValue } from "@/modules/integrations/webhook-secrets/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { disconnectChannel } from "./channels/store";
import { retryLeadMessage, replyToLead } from "./conversations/mutations";
import { getLeadConversation, listAccountConversationLeads } from "./conversations/queries";
import { runQualifyBot } from "./qualify/runner";
import { raiseOverdueInsights } from "./routing-store";
import {
  acceptSuggestedLead,
  linkLeadIdentity,
  mergeSuggestedLead,
  rejectSuggestedLead,
  reviewSuggestedLeads,
  runLeadSourceNow,
  unlinkLeadIdentity,
  updateLeadSource,
} from "./mutations";
import {
  countSuggested,
  getLeadReview,
  getLeadSourcesView,
  getReviewLead,
  listReviewLeads,
  listSourceRuns,
  searchMergeTargets,
} from "./queries";
import { ensureLeadSources, runSource } from "./runner";
import { parseReviewParams } from "./service";
import { source as metaLeadAds } from "./sources/meta-lead-ads/index";
import { pendingOf } from "./sources/meta-lead-ads/mapping";
import { handleLeadWebhook } from "./webhooks/handler";
import { submitReferral } from "./links/handler";
import { createIntakeLink, setIntakeLinkActive } from "./links/mutations";
import { listIntakeLinks, listPartnerNames } from "./links/queries";
import { generateLeadSourceSecret } from "./webhooks/mutations";
import { leadSecretContext } from "./webhooks/service";

// ADR-005 for the lead engine intake (E13-03): account matching, merging and dedupe happen only
// inside the organisation. Two organisations hold the same company, the same website, the same
// channel id and the same signal; neither can see, change or be matched against the other's.
const TAG = `lgi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-03T08:00:00.000Z");
const PSID = `${TAG}-psid`;
const SITE = `${TAG}-foods.zm`;
/** One WhatsApp number both organisations have an open lead for (E13-10). */
const WA = `+26097${String(Date.now() % 10_000_000).padStart(7, "0")}`;

type World = {
  org: TestOrg;
  admin: SessionUser;
  accountId: string;
  suggestedId: string;
  identityId: string;
  whatsappLeadId: string;
  leadId: string;
  messageId: string;
};
let a: World;
let b: World;

const signal = (): IntakeItem => ({
  channel: "TENDER",
  sourceKey: "tenders",
  company: `${TAG} Mansa Water Trust`,
  evidence: [{ url: `https://tenders.example.zm/${TAG}/1`, snippet: "Fibre", kind: "NOTICE" }],
});
const idOf = (out: IntakeOutcome) => ("leadId" in out ? out.leadId : "");

async function world(suffix: string): Promise<World> {
  const org = await createTestOrg(`${TAG}${suffix}`);
  const admin = await org.user("admin", "ADMIN");
  const account = await org.db.account.create({
    data: {
      name: `${TAG} Kafue Foods`,
      sector: "RETAIL",
      ownerId: admin.id,
      website: `https://www.${SITE}`,
    },
  });
  await org.db.leadSource.create({ data: { key: "chat-widget", threshold: 95 } });
  const suggested = await ingestLead(signal(), { actor: null, organisationId: org.id, now: AT });
  const lead = await org.db.lead.create({
    data: { company: `${TAG} Messenger Person`, contactName: "Grace", status: "NEW" },
  });
  const identity = await org.db.leadIdentity.create({
    data: { kind: "MESSENGER", value: PSID, leadId: lead.id },
  });
  const whatsapp = await org.db.lead.create({
    data: {
      company: `${TAG} WhatsApp Person`,
      contactName: "Mutinta",
      status: "NEW",
      channel: "WHATSAPP",
      identities: { create: { kind: "WHATSAPP", value: WA } },
    },
  });
  // E13-47: a failed reply on the thread, the same in both organisations.
  const message = await org.db.leadMessage.create({
    data: {
      leadId: lead.id,
      channel: "FACEBOOK",
      direction: "OUT",
      body: "Thanks for writing",
      status: "FAILED",
      sentById: admin.id,
    },
  });
  return {
    org,
    admin,
    accountId: account.id,
    suggestedId: idOf(suggested),
    identityId: identity.id,
    whatsappLeadId: whatsapp.id,
    leadId: lead.id,
    messageId: message.id,
  };
}

async function snapshot(organisationId: string) {
  const where = { organisationId };
  const orderBy = { id: "asc" } as const;
  return {
    leads: await db.lead.findMany({ where, orderBy }),
    evidence: await db.leadEvidence.findMany({ where, orderBy }),
    messages: await db.leadMessage.findMany({ where, orderBy }),
    identities: await db.leadIdentity.findMany({ where, orderBy }),
    accounts: await db.account.findMany({ where, orderBy }),
    audit: await db.auditLog.count({ where }),
  };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

let before: Awaited<ReturnType<typeof snapshot>>;

beforeAll(async () => {
  a = await world("a");
  b = await world("b");
  before = await snapshot(b.org.id);
});

afterAll(async () => {
  await a?.org.remove();
  await b?.org.remove();
  await db.$disconnect();
});

const ingestA = (item: IntakeItem) =>
  ingestLead(item, { actor: null, organisationId: a.org.id, now: AT });

describe("intake matching stays inside the organisation", () => {
  it("lets the same company be a suggested lead in both organisations", async () => {
    expect(a.suggestedId).not.toBe(b.suggestedId);
    expect(await a.org.db.lead.count({ where: { id: b.suggestedId } })).toBe(0);
  });

  it("links a sender only to the caller's organisation's account with that website", async () => {
    const out = await ingestA({ channel: "EMAIL", from: `ops@${SITE}`, channelRef: `${TAG}-1` });
    const lead = await a.org.db.lead.findUniqueOrThrow({ where: { id: idOf(out) } });
    expect(lead).toMatchObject({ accountId: a.accountId, ownerId: a.admin.id });
  });

  it("does not link to another organisation's account named by id", async () => {
    const out = await ingestA({
      channel: "SIGNAL",
      sourceKey: "renewals",
      kind: "RENEWAL",
      company: `${TAG} Elsewhere`,
      accountId: b.accountId,
      email: `x@${TAG}-else.zm`,
    });
    const lead = await a.org.db.lead.findUniqueOrThrow({ where: { id: idOf(out) } });
    expect(lead.accountId).toBeNull();
  });

  it("does not join another organisation's lead through a shared channel id", async () => {
    const out = await ingestA({
      channel: "FACEBOOK",
      sourceKey: "facebook-messenger",
      identities: [{ kind: "MESSENGER", value: `${PSID}-new` }],
    });
    expect(out.kind).toBe("CREATED");
    // The same psid both organisations hold joins each one's own lead only.
    const joined = await ingestA({
      channel: "FACEBOOK",
      identities: [{ kind: "MESSENGER", value: PSID }],
      message: "Hi",
    });
    const own = await a.org.db.leadIdentity.findFirstOrThrow({ where: { value: PSID } });
    expect(joined).toEqual({ kind: "MERGED", leadId: own.leadId });
  });

  it("uses the caller's organisation's threshold, not another's", async () => {
    await a.org.db.leadSource.update({
      where: { organisationId_key: { organisationId: a.org.id, key: "chat-widget" } },
      data: { threshold: 70 },
    });
    const out = await ingestA({
      channel: "CHAT",
      sourceKey: "chat-widget",
      confidence: 85,
      email: `chat@${TAG}-a.zm`,
    });
    expect(out).toMatchObject({ kind: "CREATED", status: "NEW" });
  });
});

describe("review reads and writes across organisations", () => {
  it("does not show another organisation's lead review", async () => {
    expect(await getLeadReview(a.admin, b.suggestedId)).toBeNull();
    expect(await getLeadReview(b.admin, b.suggestedId)).not.toBeNull();
  });

  it("answers NOT_FOUND when reviewing another organisation's lead", async () => {
    expect(await code(acceptSuggestedLead(a.admin, b.suggestedId))).toBe("NOT_FOUND");
    expect(await code(rejectSuggestedLead(a.admin, b.suggestedId, { reason: "x" }))).toBe(
      "NOT_FOUND",
    );
    expect(
      await code(mergeSuggestedLead(a.admin, b.suggestedId, { intoLeadId: a.suggestedId })),
    ).toBe("NOT_FOUND");
    expect(
      await code(mergeSuggestedLead(a.admin, a.suggestedId, { intoLeadId: b.suggestedId })),
    ).toBe("NOT_FOUND");
  });

  it("cannot link or unlink ids on another organisation's lead", async () => {
    expect(
      await code(linkLeadIdentity(a.admin, b.suggestedId, { kind: "X", value: "taken" })),
    ).toBe("NOT_FOUND");
    const bLead = await b.org.db.leadIdentity.findUniqueOrThrow({ where: { id: b.identityId } });
    expect(await code(unlinkLeadIdentity(a.admin, bLead.leadId!, b.identityId))).toBe("NOT_FOUND");
    // An id of B's on A's own lead is not B's identity row.
    expect(await code(unlinkLeadIdentity(a.admin, a.suggestedId, b.identityId))).toBe("NOT_FOUND");
  });
});

describe("lead sources stay inside the organisation (E13-04)", () => {
  it("a run in A reads and writes A's source row and run log only", async () => {
    const bRow = await b.org.db.leadSource.create({
      data: { key: "tenders", enabled: true, threshold: 40 },
    });
    const out = await runLeadSourceNow(a.admin, { key: "tenders" });
    expect(out.status).toBe("SKIPPED");
    const aRows = await a.org.db.leadSource.findMany({ select: { id: true } });
    expect(aRows.map((r) => r.id)).not.toContain(bRow.id);
    expect(await a.org.db.leadSourceRun.count({ where: { id: out.runId! } })).toBe(1);
    expect(await b.org.db.leadSourceRun.count()).toBe(0);
    expect(await b.org.db.leadSource.findUniqueOrThrow({ where: { id: bRow.id } })).toEqual(bRow);
  });
});

describe("the review queue stays inside the organisation (E13-08)", () => {
  it("lists and counts only the organisation's own suggestions", async () => {
    const list = await listReviewLeads(a.admin, parseReviewParams({ view: "suggested" }));
    const ids = list.rows.map((r) => r.id);
    expect(ids).toContain(a.suggestedId);
    expect(ids).not.toContain(b.suggestedId);
    expect(await countSuggested(a.admin)).toBe(
      await a.org.db.lead.count({ where: { status: "SUGGESTED" } }),
    );
    const bList = await listReviewLeads(b.admin, parseReviewParams({ view: "suggested", q: TAG }));
    expect(bList.rows.map((r) => r.id)).toEqual([b.suggestedId]);
  });

  it("does not open another organisation's suggestion or offer its leads to merge into", async () => {
    expect(await getReviewLead(a.admin, b.suggestedId)).toBeNull();
    const targets = await searchMergeTargets(a.admin, a.suggestedId, TAG);
    expect(targets.map((t) => t.id)).not.toContain(b.suggestedId);
    expect(targets.length).toBeGreaterThan(0);
  });

  it("bulk review cannot touch another organisation's suggestion", async () => {
    const out = await reviewSuggestedLeads(a.admin, { action: "accept", ids: [b.suggestedId] });
    expect(out.done).toEqual([]);
    expect(out.failed).toEqual([{ id: b.suggestedId, message: "That lead isn't available." }]);
  });
});

describe("the Lead sources page stays inside the organisation (E13-09)", () => {
  it("shows and changes only the organisation's own sources and runs", async () => {
    await b.org.db.leadSource.updateMany({
      where: { key: "tenders" },
      data: { lastStatus: "FAILED" },
    });
    const view = await getLeadSourcesView(a.admin);
    expect(view.sources.find((s) => s.key === "tenders")?.lastRun?.status).not.toBe("FAILED");
    const aRunIds = (await listSourceRuns(a.admin, "tenders")).map((r) => r.id);
    const bRunIds = (await b.org.db.leadSourceRun.findMany({ select: { id: true } })).map(
      (r) => r.id,
    );
    expect(aRunIds.filter((id) => bRunIds.includes(id))).toEqual([]);
    const bBefore = await b.org.db.leadSource.findFirstOrThrow({ where: { key: "tenders" } });
    await updateLeadSource(a.admin, "tenders", { threshold: 12 });
    expect(await b.org.db.leadSource.findFirstOrThrow({ where: { key: "tenders" } })).toEqual(
      bBefore,
    );
  });
});

describe("lead webhooks and connected channels stay inside the organisation (E13-05)", () => {
  const KEY = `${TAG}-leadgen-encryption-key-at-least-32-chars`;
  const config = {
    key: KEY,
    metaAppSecret: `${TAG}-meta`,
    metaVerifyToken: undefined,
    tiktokAppSecret: undefined,
  };
  const hmac = (secret: string, body: string) =>
    `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
  const post = (source: string, slug: string | null, body: string, h: Record<string, string>) =>
    handleLeadWebhook(
      {
        method: "POST",
        source,
        query: new URLSearchParams(slug ? { org: slug } : {}),
        headers: { get: (n: string) => h[n.toLowerCase()] ?? null },
        rawBody: body,
      },
      { config: () => config, now: () => AT },
    );

  it("one organisation's source secret never verifies a call for another", async () => {
    const saved = process.env.LEADGEN_ENCRYPTION_KEY;
    process.env.LEADGEN_ENCRYPTION_KEY = KEY;
    try {
      const { secret } = await generateLeadSourceSecret(a.admin, { key: "events" });
      const aBox = (await a.org.db.leadSource.findFirstOrThrow({ where: { key: "events" } }))
        .secret;
      // B holds A's sealed value: it is bound to A's row, so it does not open for B.
      await b.org.db.leadSource.upsert({
        where: { organisationId_key: { organisationId: b.org.id, key: "events" } },
        create: { key: "events", secret: aBox },
        update: { secret: aBox },
      });
      const body = JSON.stringify({ event: "x" });
      const toB = await post("events", b.org.slug, body, { "x-signature": hmac(secret, body) });
      expect(toB.status).toBe(503);
      const bSecret = `${TAG}-b-secret`;
      await b.org.db.leadSource.updateMany({
        where: { key: "events" },
        data: { secret: sealValue(bSecret, KEY, leadSecretContext(b.org.id, "events")) },
      });
      expect(
        (await post("events", a.org.slug, body, { "x-signature": hmac(bSecret, body) })).status,
      ).toBe(401);
      expect(
        (await post("events", b.org.slug, body, { "x-signature": hmac(secret, body) })).status,
      ).toBe(401);
      expect(
        (await post("events", b.org.slug, body, { "x-signature": hmac(bSecret, body) })).status,
      ).toBe(202);
      expect(await a.org.db.integrationLog.count({ where: { adapter: "LEAD_WEBHOOK" } })).toBe(0);
    } finally {
      if (saved === undefined) delete process.env.LEADGEN_ENCRYPTION_KEY;
      else process.env.LEADGEN_ENCRYPTION_KEY = saved;
    }
  });

  it("A's connected account routes only to A, and B cannot see or disconnect it", async () => {
    const page = await a.org.db.channelConnection.create({
      data: { provider: "FACEBOOK", externalAccountId: `${TAG}-page-a` },
    });
    const body = JSON.stringify({
      object: "page",
      entry: [{ id: `${TAG}-page-a`, messaging: [{}] }],
    });
    const res = await post("meta", null, body, {
      "x-hub-signature-256": hmac(`${TAG}-meta`, body),
    });
    // Messenger is built (E13-11): the empty event is read and gives no item.
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { fetched: 0, created: 0 } });
    expect(await a.org.db.integrationLog.count({ where: { adapter: "LEAD_WEBHOOK" } })).toBe(1);
    // B's one row is its own events call above; the page's call wrote nothing in B.
    expect(await b.org.db.integrationLog.count({ where: { adapter: "LEAD_WEBHOOK" } })).toBe(1);
    expect(await code(disconnectChannel(b.admin, { id: page.id }))).toBe("NOT_FOUND");
    expect(await b.org.db.channelConnection.count({ where: { id: page.id } })).toBe(0);
    expect(await a.org.db.channelConnection.count({ where: { id: page.id } })).toBe(1);
  });

  it("a Messenger message to A's Page joins only A's lead for that sender (E13-11)", async () => {
    const body = JSON.stringify({
      object: "page",
      entry: [
        {
          id: `${TAG}-page-a`,
          messaging: [
            {
              sender: { id: PSID },
              recipient: { id: `${TAG}-page-a` },
              timestamp: 1796288400000,
              message: { mid: `${TAG}-mid-1`, text: "Still interested in the fibre quote" },
            },
          ],
        },
      ],
    });
    const res = await post("meta", null, body, {
      "x-hub-signature-256": hmac(`${TAG}-meta`, body),
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { fetched: 1 } });
    expect(await a.org.db.leadMessage.count({ where: { externalId: `${TAG}-mid-1` } })).toBe(1);
    // B holds the same sender id on its own lead: nothing reached it, and B cannot read A's.
    expect(await b.org.db.leadMessage.count({ where: { externalId: `${TAG}-mid-1` } })).toBe(0);
  });
});

describe("WhatsApp messages stay inside the organisation (E13-10)", () => {
  const config = {
    key: undefined,
    metaAppSecret: `${TAG}-meta`,
    metaVerifyToken: undefined,
    tiktokAppSecret: undefined,
  };
  const deliver = (accountId: string, messageId: string) => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: accountId,
          changes: [
            {
              field: "messages",
              value: {
                contacts: [{ profile: { name: "Mutinta" }, wa_id: WA.slice(1) }],
                messages: [
                  {
                    from: WA.slice(1),
                    id: messageId,
                    timestamp: "1796288400",
                    type: "text",
                    text: { body: "Is fibre available in Chipata?" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    return handleLeadWebhook(
      {
        method: "POST",
        source: "whatsapp",
        query: new URLSearchParams(),
        headers: {
          get: (n: string) =>
            n.toLowerCase() === "x-hub-signature-256"
              ? `sha256=${createHmac("sha256", `${TAG}-meta`).update(body, "utf8").digest("hex")}`
              : null,
        },
        rawBody: body,
      },
      { config: () => config, now: () => AT },
    );
  };

  it("a message to A's number joins only A's lead for that number, never B's", async () => {
    await a.org.db.channelConnection.create({
      data: { provider: "WHATSAPP", externalAccountId: `${TAG}-waba-a` },
    });
    const res = await deliver(`${TAG}-waba-a`, `wamid.${TAG}.1`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ data: { merged: 1, created: 0 } });
    const own = await a.org.db.leadMessage.findMany({ where: { leadId: a.whatsappLeadId } });
    expect(own.map((m) => m.externalId)).toEqual([`wamid.${TAG}.1`]);
    // B cannot read A's conversation, even by the lead id or the message id.
    expect(await b.org.db.leadMessage.count({ where: { leadId: a.whatsappLeadId } })).toBe(0);
    expect(await b.org.db.leadMessage.count({ where: { externalId: `wamid.${TAG}.1` } })).toBe(0);
    expect(await b.org.db.leadMessage.count({ where: { leadId: b.whatsappLeadId } })).toBe(0);
  });

  it("B cannot change A's WhatsApp lead, and an account only A connected never reaches B", async () => {
    const changed = await b.org.db.lead.updateMany({
      where: { id: a.whatsappLeadId },
      data: { notes: "taken over" },
    });
    expect(changed.count).toBe(0);
    // B has no WhatsApp account connected: a call for an account nobody connected writes nothing.
    const res = await deliver(`${TAG}-waba-b`, `wamid.${TAG}.2`);
    expect(res.status).toBe(401);
  });
});

describe("phone call leads stay inside the organisation (E13-23)", () => {
  // Two organisations of their own, so the snapshot of B above is not touched.
  const KEY = `${TAG}-leadgen-encryption-key-at-least-32-chars`;
  const config = {
    key: KEY,
    metaAppSecret: undefined,
    metaVerifyToken: undefined,
    tiktokAppSecret: undefined,
  };
  const CONTACT_PHONE = "+260955800111";
  const LEAD_PHONE = "+260955800222";
  let c: TestOrg;
  let d: TestOrg;
  let cSecret: string;
  let dRep: SessionUser;
  let dLeadId: string;
  let saved: string | undefined;

  const callTo = (org: TestOrg, secret: string, event: Record<string, unknown>) => {
    const body = JSON.stringify({
      direction: "inbound",
      startedAt: "2026-12-08T09:00:00Z",
      answered: false,
      ...event,
    });
    const sig = `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
    return handleLeadWebhook(
      {
        method: "POST",
        source: "telephony",
        query: new URLSearchParams({ org: org.slug }),
        headers: { get: (n: string) => (n.toLowerCase() === "x-signature" ? sig : null) },
        rawBody: body,
      },
      { config: () => config, now: () => AT },
    );
  };

  beforeAll(async () => {
    saved = process.env.LEADGEN_ENCRYPTION_KEY;
    process.env.LEADGEN_ENCRYPTION_KEY = KEY;
    c = await createTestOrg(`${TAG}tc`);
    d = await createTestOrg(`${TAG}td`);
    const cAdmin = await c.user("admin", "ADMIN");
    const dAdmin = await d.user("admin", "ADMIN");
    dRep = await d.user("rep", "REP");
    ({ secret: cSecret } = await generateLeadSourceSecret(cAdmin, { key: "telephony" }));
    await generateLeadSourceSecret(dAdmin, { key: "telephony" });
    const account = await d.db.account.create({
      data: { name: `${TAG} D Haulage`, sector: "RETAIL", ownerId: dAdmin.id },
    });
    await d.db.contact.create({
      data: { accountId: account.id, firstName: "Mapalo", lastName: "Zulu", phone: CONTACT_PHONE },
    });
    const lead = await d.db.lead.create({
      data: { company: `${TAG} D Caller`, contactName: "Caller", phone: LEAD_PHONE, status: "NEW" },
    });
    dLeadId = lead.id;
  }, 120_000);

  afterAll(async () => {
    if (saved === undefined) delete process.env.LEADGEN_ENCRYPTION_KEY;
    else process.env.LEADGEN_ENCRYPTION_KEY = saved;
    await c?.remove();
    await d?.remove();
  });

  it("is not matched against another organisation's contact, lead or rep", async () => {
    const dBefore = await snapshot(d.id);
    const dEvents = await d.db.engagementEvent.count();
    expect((await callTo(c, cSecret, { id: `${TAG}-c1`, from: CONTACT_PHONE })).status).toBe(200);
    expect(
      (
        await callTo(c, cSecret, {
          id: `${TAG}-c2`,
          from: LEAD_PHONE,
          answered: true,
          agentEmail: dRep.email,
        })
      ).status,
    ).toBe(200);
    // Both calls are new leads in C: D's contact got no event, D's lead was not joined, and
    // D's rep does not own C's lead.
    const cLeads = await c.db.lead.findMany({
      where: { sourceKey: "telephony" },
      select: { id: true, phone: true, ownerId: true },
      orderBy: { phone: "asc" },
    });
    expect(cLeads.map((l) => l.phone)).toEqual([CONTACT_PHONE, LEAD_PHONE]);
    expect(cLeads.every((l) => l.ownerId === null)).toBe(true);
    expect(cLeads.map((l) => l.id)).not.toContain(dLeadId);
    expect(await d.db.engagementEvent.count()).toBe(dEvents);
    expect(await snapshot(d.id)).toEqual(dBefore);
  });

  it("C cannot see D's call leads, and C's secret does not deliver a call to D", async () => {
    expect((await callTo(d, cSecret, { id: `${TAG}-d1`, from: "0977800333" })).status).toBe(401);
    expect(await d.db.lead.count({ where: { phone: "+260977800333" } })).toBe(0);
    expect(await c.db.lead.count({ where: { id: dLeadId } })).toBe(0);
  });
});

describe("X leads and cursors stay inside the organisation (E13-25)", () => {
  let c: TestOrg;
  let d: TestOrg;
  const xLeads = (org: TestOrg) =>
    org.db.lead.findMany({ where: { sourceKey: "x" }, select: { id: true, channelRef: true } });
  const xConfig = async (org: TestOrg) =>
    (await org.db.leadSource.findFirstOrThrow({ where: { key: "x" } })).config;

  beforeAll(async () => {
    c = await createTestOrg(`${TAG}xc`);
    d = await createTestOrg(`${TAG}xd`);
    for (const org of [c, d]) {
      await ensureLeadSources(org.db);
      await org.db.leadSource.updateMany({
        where: { key: "x" },
        data: { enabled: true, config: { keywords: ["internet provider"], cursor: {} } },
      });
    }
  }, 120_000);

  afterAll(async () => {
    await c?.remove();
    await d?.remove();
  });

  it("each organisation reads from its own last seen ids and makes its own leads", async () => {
    const dConfig = await xConfig(d);
    expect((await runSource(c.id, "x", { now: AT, deps: { mode: () => "mock" } })).fetched).toBe(3);
    // C's run moved only C's cursor.
    expect(await xConfig(d)).toEqual(dConfig);
    expect(await xLeads(d)).toHaveLength(0);
    // D still reads everything, and the same handles are not matched against C's leads.
    const out = await runSource(d.id, "x", { now: AT, deps: { mode: () => "mock" } });
    expect(out).toMatchObject({ fetched: 3, suggested: 3, merged: 0 });
    const cIds = (await xLeads(c)).map((l) => l.id);
    const dIds = (await xLeads(d)).map((l) => l.id);
    expect(dIds).toHaveLength(3);
    expect(dIds.filter((id) => cIds.includes(id))).toEqual([]);
    expect(await c.db.lead.count({ where: { id: { in: dIds } } })).toBe(0);
  });
});

describe("the renewals source stays inside the organisation (E13-17)", () => {
  it("reads only A's contracts, and cannot link A's lead to B's account or contract", async () => {
    const contractIn = async (w: World) => {
      const template = await w.org.db.contractTemplate.create({
        data: { name: `${TAG} MSA`, body: "# MSA" },
      });
      return w.org.db.contract.create({
        data: {
          accountId: w.accountId,
          templateId: template.id,
          title: `${TAG} Kafue Foods MSA`,
          status: "ACTIVE",
          annualValue: 10_000_000,
          startDate: new Date(AT.getTime() - 300 * 86_400_000),
          endDate: new Date(AT.getTime() + 20 * 86_400_000),
          mergeData: {},
        },
      });
    };
    const aContract = await contractIn(a);
    const bContract = await contractIn(b);
    // Earlier blocks may already have made A's rows (a run fills them in), so upsert.
    await a.org.db.leadSource.upsert({
      where: { organisationId_key: { organisationId: a.org.id, key: "renewals" } },
      create: { key: "renewals", enabled: true },
      update: { enabled: true },
    });

    const out = await runSource(a.org.id, "renewals", { now: AT });
    expect(out.created).toBe(1);
    // The leads this run made (reference renewals:<contract>:<end>); an earlier block of this file
    // ingests its own RENEWAL item with sourceKey "renewals" and no reference.
    const aLeads = await a.org.db.lead.findMany({
      where: { sourceKey: "renewals", channelRef: { startsWith: "renewals:" } },
    });
    expect(aLeads.map((l) => [l.contractId, l.accountId])).toEqual([[aContract.id, a.accountId]]);
    expect(await b.org.db.lead.count({ where: { sourceKey: "renewals" } })).toBe(0);
    expect(await b.org.db.lead.count({ where: { contractId: bContract.id } })).toBe(0);

    // A renewal item naming B's account and contract is never matched against them.
    const named = await ingestA({
      channel: "SIGNAL",
      sourceKey: "renewals",
      kind: "RENEWAL",
      channelRef: `renewals:${bContract.id}:x`,
      company: `${TAG} Other Renewal Co`,
      accountId: b.accountId,
      contractId: bContract.id,
      evidence: [{ snippet: "Ends soon", kind: "CONTRACT" }],
    });
    const lead = await a.org.db.lead.findUniqueOrThrow({ where: { id: idOf(named) } });
    expect(lead.accountId).not.toBe(b.accountId);
    expect(lead.contractId).toBeNull();

    // B's renewals page shows no lead from A, and A cannot see B's contract as a renewal.
    const bRows = await listRenewals(b.admin, AT);
    expect(bRows.find((r) => r.id === bContract.id)?.renewalLead ?? null).toBeNull();
    expect((await listRenewals(a.admin, AT)).map((r) => r.id)).not.toContain(bContract.id);
  });
});

// E13-18: routing reads only the organisation's own members, territories and leads.
describe("lead routing and the first-response timer", () => {
  it("never gives A's lead to B's member, and B's overdue check cannot see A's lead", async () => {
    // B has a rep working every RETAIL lead through a territory; A has no rule at all.
    const bRep = await b.org.user("route-rep", "REP");
    const team = await b.org.db.team.create({ data: { name: `${TAG} B team` } });
    await b.org.db.teamMember.create({ data: { teamId: team.id, userId: bRep.id } });
    await b.org.db.territory.create({
      data: { name: `${TAG} B retail`, sectors: ["RETAIL"], regions: [], teamId: team.id },
    });
    const out = await ingestLead(
      {
        channel: "WEB_FORM",
        company: `${TAG} Routed Shop`,
        email: `x@${TAG}-routed.zm`,
        sector: "RETAIL",
      },
      { actor: null, organisationId: a.org.id, now: AT },
    );
    const lead = await a.org.db.lead.findUniqueOrThrow({ where: { id: idOf(out) } });
    expect(lead.ownerId).not.toBe(bRep.id);
    expect(lead.slaDueAt).not.toBeNull();
    // B cannot read A's lead or its deadline.
    expect(await b.org.db.lead.count({ where: { id: lead.id } })).toBe(0);
    // B's overdue check, long after A's deadline, raises nothing about A's lead.
    const later = new Date(AT.getTime() + 30 * 86_400_000);
    await raiseOverdueInsights(b.org.id, b.org.db, later);
    expect(await b.org.db.insight.count({ where: { linkHref: `/leads?open=${lead.id}` } })).toBe(0);
    expect(await raiseOverdueInsights(a.org.id, a.org.db, later)).toBeGreaterThan(0);
    expect(await a.org.db.insight.count({ where: { linkHref: `/leads?open=${lead.id}` } })).toBe(1);
    await b.org.db.territory.deleteMany({ where: { teamId: team.id } });
    await b.org.db.teamMember.deleteMany({ where: { teamId: team.id } });
    await b.org.db.team.delete({ where: { id: team.id } });
  });
});

describe("lead conversations stay inside the organisation (E13-47)", () => {
  const noNetwork: ConversationDeps = {
    mode: "mock",
    integrationsUrl: "http://mock.invalid",
    http: async () => ({ status: 200, body: { message_id: `${TAG}-x` } }),
  };

  it("does not show another organisation's thread", async () => {
    expect(await getLeadConversation(a.admin, b.leadId)).toBeNull();
    expect(await listAccountConversationLeads(a.admin, b.accountId)).toEqual([]);
  });

  it("cannot reply to another organisation's lead or retry its message", async () => {
    expect(await code(replyToLead(a.admin, { leadId: b.leadId, body: "Hello" }, noNetwork))).toBe(
      "NOT_FOUND",
    );
    expect(await code(retryLeadMessage(a.admin, { messageId: b.messageId }, noNetwork))).toBe(
      "NOT_FOUND",
    );
  });

  it("A's own thread shows only A's messages, never B's on the same channel id", async () => {
    const view = await getLeadConversation(a.admin, a.leadId);
    const ids = view?.messages.map((m) => m.id) ?? [];
    expect(ids).toContain(a.messageId);
    expect(ids).not.toContain(b.messageId);
    const ownIds = (await a.org.db.leadMessage.findMany({ select: { id: true } })).map((m) => m.id);
    expect(ids.every((id) => ownIds.includes(id))).toBe(true);
  });
});

describe("the qualify bot stays inside the organisation (E13-16)", () => {
  const failing: ConversationDeps = {
    mode: "mock",
    integrationsUrl: "http://mock.invalid",
    http: async () => ({ status: 500, body: {} }),
  };

  it("cannot run on another organisation's lead, and sends or writes nothing there", async () => {
    const out = await runQualifyBot(a.org.id, b.leadId, { deps: failing });
    expect(out).toMatchObject({ kind: "none" });
    expect(out.sent).toBeUndefined();
  });

  it("reads A's own switch and writes its reply to A only, never to B's lead on the same id", async () => {
    // Only A turns the bot on; B gets nothing (the snapshot below shows B unchanged).
    // Earlier blocks may already have made A's rows (a webhook delivery fills them in), so upsert.
    await a.org.db.leadSource.upsert({
      where: { organisationId_key: { organisationId: a.org.id, key: "facebook-messenger" } },
      create: { key: "facebook-messenger", config: { qualifyBot: { enabled: true } } },
      update: { config: { qualifyBot: { enabled: true } } },
    });
    const lead = await a.org.db.lead.create({
      data: {
        company: `${TAG} Bot Person`,
        contactName: "Mutale",
        channel: "FACEBOOK",
        sourceKey: "facebook-messenger",
        identities: { create: { kind: "MESSENGER", value: `${PSID}-bot` } },
        messages: { create: { channel: "FACEBOOK", direction: "IN", body: "Hello" } },
      },
    });
    const out = await runQualifyBot(a.org.id, lead.id, {
      deps: {
        mode: "mock",
        integrationsUrl: "http://mock.invalid",
        http: async () => ({ status: 200, body: { message_id: `${TAG}-bot-1` } }),
      },
    });
    expect(out).toMatchObject({ kind: "first", sent: true });
    expect(await b.org.db.leadMessage.count({ where: { externalId: `${TAG}-bot-1` } })).toBe(0);
  });
});

describe("referral links stay inside the organisation (E13-19)", () => {
  it("A's link lands only in A, is not matched against B's lead, and B cannot see or change it", async () => {
    const email = `${TAG}-referred@example.zm`;
    const inB = await b.org.db.lead.create({
      data: { company: `${TAG} Referred Co`, contactName: "Ref", email, status: "NEW" },
    });
    const link = await createIntakeLink(a.admin, { kind: "PARTNER", label: `${TAG} A Partner` });
    const res = await submitReferral(
      { company: `${TAG} Referred Co`, contactName: "Ref", email },
      {
        token: link.token,
        clientKey: "iso",
        now: AT,
        limiter: createRateLimiter({ limit: 9, windowMs: 1 }),
      },
    );
    expect(res).toEqual({ ok: true });
    const inA = await a.org.db.lead.findFirstOrThrow({ where: { email } });
    expect(inA).toMatchObject({ channel: "REFERRAL", campaign: `${TAG} A Partner` });
    expect(inA.id).not.toBe(inB.id);
    expect(await b.org.db.lead.count({ where: { email } })).toBe(1);
    expect(await b.org.db.lead.findUniqueOrThrow({ where: { id: inB.id } })).toMatchObject({
      channel: "MANUAL",
      campaign: null,
    });

    expect((await listIntakeLinks(b.admin, ["PARTNER"])).map((l) => l.id)).not.toContain(link.id);
    expect(await listPartnerNames(b.admin)).not.toContain(`${TAG} A Partner`);
    await expect(
      setIntakeLinkActive(b.admin, { id: link.id, active: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await a.org.db.intakeLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      active: true,
    });
    await expect(
      b.org.db.intakeLink.update({ where: { id: link.id }, data: { active: false } }),
    ).rejects.toThrow();

    // B's own lead was only this block's fixture: remove it so the snapshot of B below holds.
    await b.org.db.lead.delete({ where: { id: inB.id } });
  });
});

describe("after all of that", () => {
  it("the other organisation's rows are unchanged", async () => {
    expect(await snapshot(b.org.id)).toEqual(before);
  });
});

// After the snapshot check on purpose: here B gets Meta lead ads of its own.
describe("Meta lead ads stay inside the organisation (E13-12)", () => {
  const secret = `${TAG}-meta-lead-ads`;
  const config = {
    key: undefined,
    metaAppSecret: secret,
    metaVerifyToken: undefined,
    tiktokAppSecret: undefined,
    mode: "mock" as const,
  };
  const pageA = `${TAG}-lads-a`;
  const pageB = `${TAG}-lads-b`;
  const call = (pageId: string, leadgenId: string) => {
    const rawBody = JSON.stringify({
      object: "page",
      entry: [
        {
          id: pageId,
          changes: [{ field: "leadgen", value: { leadgen_id: leadgenId, page_id: pageId } }],
        },
      ],
    });
    const signature = `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
    return handleLeadWebhook(
      {
        method: "POST",
        source: "meta",
        query: new URLSearchParams(),
        headers: {
          get: (n: string) => (n.toLowerCase() === "x-hub-signature-256" ? signature : null),
        },
        rawBody,
      },
      { config: () => config, now: () => AT },
    );
  };
  const adsLeads = (w: World) =>
    w.org.db.lead.findMany({ where: { sourceKey: "meta-lead-ads" }, select: { channelRef: true } });
  const pendingIds = async (w: World) =>
    pendingOf(
      (await w.org.db.leadSource.findFirstOrThrow({ where: { key: "meta-lead-ads" } })).config,
    ).map((p) => p.leadgenId);

  beforeAll(async () => {
    for (const [w, page] of [
      [a, pageA],
      [b, pageB],
    ] as const) {
      await ensureLeadSources(w.org.db);
      await w.org.db.leadSource.updateMany({
        where: { key: "meta-lead-ads" },
        data: { enabled: true },
      });
      await w.org.db.channelConnection.create({
        data: { provider: "FACEBOOK", externalAccountId: page },
      });
    }
  });

  it("A's form lands only in A, and its failed fetch is pending only in A", async () => {
    expect((await call(pageA, "990000000000001")).status).toBe(200);
    expect((await call(pageA, "990000000000009")).status).toBe(200);
    expect(await adsLeads(a)).toEqual([{ channelRef: "990000000000001" }]);
    expect(await pendingIds(a)).toEqual(["990000000000009"]);
    expect(await adsLeads(b)).toEqual([]);
    expect(await pendingIds(b)).toEqual([]);
    expect(await b.org.db.integrationLog.count({ where: { adapter: "META_LEAD_ADS" } })).toBe(0);
  });

  it("the same leadgen id in B is B's own lead, not matched against A's", async () => {
    const res = await call(pageB, "990000000000001");
    expect(res.body).toMatchObject({ data: { created: 1, duplicate: 0 } });
    expect(await adsLeads(b)).toEqual([{ channelRef: "990000000000001" }]);
    expect(await adsLeads(a)).toHaveLength(1);
  });

  it("B's scheduled run cannot retry, take or clear A's pending ids", async () => {
    const back = {
      ...metaLeadAds,
      fixtures: {
        ...metaLeadAds.fixtures,
        leads: {
          "990000000000009": {
            id: "990000000000009",
            field_data: [
              { name: "full_name", values: ["Natasha Zulu"] },
              { name: "email", values: ["natasha@ndola-cold-chain.example.zm"] },
            ],
          },
        },
      },
    };
    const run = await runSource(b.org.id, "meta-lead-ads", {
      now: AT,
      deps: { definition: () => back, mode: () => "mock" },
    });
    expect(run).toMatchObject({ status: "OK", fetched: 0 });
    expect(await adsLeads(b)).toEqual([{ channelRef: "990000000000001" }]);
    expect(await pendingIds(a)).toEqual(["990000000000009"]);
  });
});
