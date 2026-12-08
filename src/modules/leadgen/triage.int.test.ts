import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { classifyReply, createFakeBrutus, extractReply, type FakeBrutus } from "@/lib/fake-brutus";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import type { IntakeItem, IntakeOutcome } from "@/modules/pipeline/intake/types";
import { getLead } from "@/modules/pipeline/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { restoreRejectedLead } from "./mutations";
import { getReviewLead } from "./queries";
import { TRIAGE_KEY } from "./service";
import { DEFAULT_STEPS } from "./steps";
import { createTriageStep } from "./steps/triage";
import type { Steps } from "./steps/types";

// E13-28 against a real database: every inbound message lead is labelled by Brutus (a fake one
// here, never the real one) or, with Brutus off, by the rules table; non-sales leads are kept as
// Rejected with the label as the reason, support from a known account is logged on it, sales
// enquiries carry on with company, town and service read from the message, and a manager can
// restore a rejected lead.
const TAG = `tri${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-08T08:00:00.000Z");
const SITE = `${TAG}-millers.zm`;

let org: TestOrg;
let manager: SessionUser;
let rep: SessionUser;
let accountId: string;
let seq = 0;

const ref = () => `${TAG}-m${++seq}`;
const stepsWith = (
  brutus: FakeBrutus["deps"] | { env: { url: undefined; apiKey: undefined } },
): Steps => ({
  ...DEFAULT_STEPS,
  triage: createTriageStep({ brutus }),
});
const BRUTUS_OFF = stepsWith({ env: { url: undefined, apiKey: undefined } });
const ingest = (item: IntakeItem, steps: Steps = BRUTUS_OFF) =>
  ingestLead(item, { actor: null, organisationId: org.id, now: AT, steps });
const idOf = (out: IntakeOutcome) => ("leadId" in out ? out.leadId : "");
const lead = (id: string) => org.db.lead.findUniqueOrThrow({ where: { id } });
const phone = () => `+26096${String(Date.now() + seq).slice(-7)}`;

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
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: {
        name: `${TAG} Chongwe Millers`,
        sector: "RETAIL",
        ownerId: rep.id,
        website: `https://www.${SITE}/`,
      },
    })
  ).id;
  await org.db.product.createMany({
    data: [
      { code: "FIB", name: "Fibre Internet", category: "Connectivity", listPrice: 100 },
      { code: "COLO", name: "Colocation", category: "Data centre", listPrice: 100 },
    ],
  });
});

afterAll(async () => {
  await org?.remove();
  await db.$disconnect();
});

describe("with Brutus (the fake one)", () => {
  it("labels an inbound message with classifyText and keeps the deciding words", async () => {
    const text =
      "Dear Sir, we are suppliers of UPS batteries and would like to introduce our company.";
    const fake = createFakeBrutus([
      {
        when: (p) => p.mode === "classify",
        reply: classifyReply("SUPPLIER", "we are suppliers of UPS batteries"),
      },
    ]);
    const out = await ingest(
      { channel: "EMAIL", channelRef: ref(), email: `sales@${TAG}-ups.zm`, message: text },
      stepsWith(fake.deps),
    );
    expect(out).toMatchObject({ kind: "CREATED", status: "REJECTED" });
    const saved = await lead(idOf(out));
    expect(saved).toMatchObject({
      triage: "SUPPLIER",
      status: "REJECTED",
      rejectedReason: "Supplier offer",
    });
    expect(
      (saved.enrichment as Record<string, { value: string; quote: string }>)[TRIAGE_KEY],
    ).toMatchObject({
      value: "SUPPLIER",
      quote: "we are suppliers of UPS batteries",
    });
    expect(fake.calls.some((c) => c.mode === "classify")).toBe(true);
  });

  it("a sales enquiry carries on, with company, town and service read from the message", async () => {
    const text =
      "Hello, this is Kafue Gardens Lodge. We need a quotation for colocation at our office in Kitwe.";
    const fake = createFakeBrutus([
      { when: (p) => p.mode === "classify", reply: classifyReply("SALES", "We need a quotation") },
      {
        when: (p) => p.mode === "extract",
        reply: extractReply({
          company: { value: "Kafue Gardens Lodge", quote: "this is Kafue Gardens Lodge" },
          town: { value: "Kitwe", quote: "our office in Kitwe" },
          service: { value: "colocation", quote: "a quotation for colocation" },
        }),
      },
    ]);
    const out = await ingest(
      { channel: "WHATSAPP", channelRef: ref(), phone: phone(), message: text },
      stepsWith(fake.deps),
    );
    const saved = await lead(idOf(out));
    expect(saved.status).not.toBe("REJECTED");
    expect(saved.triage).toBe("SALES");
    expect(saved.rejectedReason).toBeNull();
    // The message named the company and the lead had none: it takes it.
    expect(saved.company).toBe("Kafue Gardens Lodge");
    const e = saved.enrichment as Record<string, { value: string; quote: string }>;
    expect(e.town).toMatchObject({ value: "Kitwe", quote: "our office in Kitwe" });
    expect(e.service).toMatchObject({ value: "colocation", quote: "a quotation for colocation" });
  });

  it("keeps an extracted value only when it is in the message", async () => {
    const text = "We need fibre at our branch, please send pricing.";
    const fake = createFakeBrutus([
      { when: (p) => p.mode === "classify", reply: classifyReply("SALES", "please send pricing") },
      {
        when: (p) => p.mode === "extract",
        reply: extractReply({
          town: { value: "Lusaka", quote: "our branch in Lusaka" },
          service: { value: "fibre", quote: "We need fibre" },
          company: { value: "Zambezi Holdings", quote: "Zambezi Holdings" },
        }),
      },
    ]);
    const out = await ingest(
      { channel: "SMS", channelRef: ref(), phone: phone(), message: text },
      stepsWith(fake.deps),
    );
    const saved = await lead(idOf(out));
    const e = saved.enrichment as Record<string, unknown>;
    expect(e.town).toBeUndefined();
    expect(e.company).toBeUndefined();
    expect(saved.company).not.toBe("Zambezi Holdings");
    expect(e.service).toMatchObject({ value: "fibre", quote: "We need fibre" });
  });

  it("a reply the checker refuses leaves the rules to decide", async () => {
    const text = "Complaint: we were charged twice, this is a billing error on account KFF-221.";
    const fake = createFakeBrutus([
      {
        when: (p) => p.mode === "classify",
        reply: classifyReply("BILLING", "this is a billing error"),
      },
    ]);
    const out = await ingest(
      { channel: "EMAIL", channelRef: ref(), email: `accounts@${TAG}-kff.zm`, message: text },
      stepsWith(fake.deps),
    );
    expect(await lead(idOf(out))).toMatchObject({
      triage: "SUPPORT",
      status: "REJECTED",
      rejectedReason: "Support request",
    });
  });
});

describe("with Brutus off, the rules table decides", () => {
  it.each([
    ["Mwapela K10,000! Tumineni ama details yenu pa link iyi.", "SPAM", "Spam"],
    ["Ndikufuna ntchito iliyonse, ndine wophunzira wa IT.", "JOB_SEEKER", "Job seeker"],
    ["Mukwai, I am looking for employment, ndefwaya incito iliyonse.", "JOB_SEEKER", "Job seeker"],
  ] as const)("%s -> Rejected as %s", async (text, label, reason) => {
    const out = await ingest({ channel: "SMS", channelRef: ref(), phone: phone(), message: text });
    expect(out).toMatchObject({ kind: "CREATED", status: "REJECTED" });
    expect(await lead(idOf(out))).toMatchObject({ triage: label, rejectedReason: reason });
  });

  it("a Bemba sales enquiry carries on, with the town found by the rules", async () => {
    const text = "Mwashibukeni, tulefwaya internet ku ofesi yesu ku Kitwe. Ni shinga pa mweshi?";
    const out = await ingest({
      channel: "WHATSAPP",
      channelRef: ref(),
      phone: phone(),
      message: text,
    });
    const saved = await lead(idOf(out));
    expect(saved.status).not.toBe("REJECTED");
    expect(saved.triage).toBe("SALES");
    expect((saved.enrichment as Record<string, { quote: string }>)[TRIAGE_KEY]?.quote).toBe(
      "tulefwaya",
    );
    expect((saved.enrichment as Record<string, { value: string }>).town?.value).toBe("Kitwe");
  });

  it("the service asked for is matched against the organisation's own products", async () => {
    const text = "Good morning, how much is colocation for two racks?";
    const out = await ingest({
      channel: "EMAIL",
      channelRef: ref(),
      email: `it@${TAG}-racks.zm`,
      message: text,
    });
    const e = (await lead(idOf(out))).enrichment as Record<string, { value: string }>;
    expect(e.service?.value).toBe("Colocation");
  });

  it("an organisation without AI in its plan never calls Brutus", async () => {
    await db.organisation.update({ where: { id: org.id }, data: { plan: "STARTER" } });
    try {
      const fake = createFakeBrutus(classifyReply("SALES", "Double your money"));
      const out = await ingest(
        {
          channel: "SMS",
          channelRef: ref(),
          phone: phone(),
          message: "Double your money with bitcoin trading.",
        },
        stepsWith(fake.deps),
      );
      expect(fake.calls).toHaveLength(0);
      expect(await lead(idOf(out))).toMatchObject({ triage: "SPAM", status: "REJECTED" });
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { plan: "ENTERPRISE" } });
    }
  });
});

describe("support from a known account", () => {
  it("becomes an engagement event on the account, and the lead is kept as Rejected", async () => {
    const text =
      "Our link has been down since 6am and the router shows a red light. Please assist.";
    const before = await org.db.engagementEvent.count({ where: { accountId } });
    const out = await ingest({
      channel: "EMAIL",
      channelRef: ref(),
      email: `ict@${SITE}`,
      message: text,
    });
    const saved = await lead(idOf(out));
    expect(saved).toMatchObject({
      triage: "SUPPORT",
      status: "REJECTED",
      rejectedReason: "Support request, logged on the account",
      accountId,
    });
    const events = await org.db.engagementEvent.findMany({
      where: { accountId },
      orderBy: { occurredAt: "desc" },
    });
    expect(events).toHaveLength(before + 1);
    expect(events[0]).toMatchObject({ body: text });
    expect(events[0]!.title).toMatch(/support/i);
  });

  it("support from someone with no account is only kept as Rejected", async () => {
    const before = await org.db.engagementEvent.count();
    const out = await ingest({
      channel: "SMS",
      channelRef: ref(),
      phone: phone(),
      message: "Intaneti yathu sikugwira ntchito kuyambira dzulo, chonde tithandizeni.",
    });
    expect(await lead(idOf(out))).toMatchObject({
      triage: "SUPPORT",
      rejectedReason: "Support request",
    });
    expect(await org.db.engagementEvent.count()).toBe(before);
  });
});

describe("what skips triage", () => {
  it("a website form submission is never triaged, whatever it says", async () => {
    const out = await ingest({
      channel: "WEB_FORM",
      company: `${TAG} Form Co`,
      contactName: "Mwila",
      email: `mwila@${TAG}-form.zm`,
      message: "Please find my CV for any vacancy.",
    });
    expect(await lead(idOf(out))).toMatchObject({ triage: null, rejectedReason: null });
    expect((await lead(idOf(out))).status).not.toBe("REJECTED");
  });

  it("an internal signal is never triaged", async () => {
    const out = await ingest({
      channel: "SIGNAL",
      kind: "EXPANSION",
      sourceKey: "expansion",
      accountId,
      message: "You have won a prize",
      evidence: [{ url: null, snippet: "Usage at 92% of the plan", kind: "USAGE" }],
    });
    expect((await lead(idOf(out))).triage).toBeNull();
  });
});

describe("the drawer shows the label and the words", () => {
  it("on a rejected lead", async () => {
    const out = await ingest({
      channel: "SMS",
      channelRef: ref(),
      phone: phone(),
      message: "You have won K50,000 in our lottery.",
    });
    const detail = await getReviewLead(manager, idOf(out));
    expect(detail).toMatchObject({ triage: { label: "SPAM", quote: "you have won" } });
  });

  it("on an open lead", async () => {
    const out = await ingest({
      channel: "SMS",
      channelRef: ref(),
      phone: phone(),
      message: "Hi, how much is a dedicated internet line?",
    });
    const row = await getLead(manager, idOf(out));
    expect(row).toMatchObject({ triage: { label: "SALES", quote: "how much" } });
  });
});

describe("a manager can restore a rejected lead", () => {
  let rejectedId: string;

  beforeAll(async () => {
    const out = await ingest({
      channel: "EMAIL",
      channelRef: ref(),
      email: `owner@${TAG}-shop.zm`,
      message: "We offer cleaning services for offices. Please find our catalogue.",
    });
    rejectedId = idOf(out);
  });

  it("a rep cannot, and nothing changes", async () => {
    expect(await code(restoreRejectedLead(rep, rejectedId))).toBe("FORBIDDEN");
    expect((await lead(rejectedId)).status).toBe("REJECTED");
  });

  it("the manager restores it: a new lead, the reason cleared, the label kept, audited", async () => {
    const out = await restoreRejectedLead(manager, rejectedId);
    expect(out).toEqual({ id: rejectedId, status: "NEW" });
    const saved = await lead(rejectedId);
    expect(saved).toMatchObject({
      status: "NEW",
      rejectedReason: null,
      triage: "SUPPLIER",
      reviewedById: manager.id,
    });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Lead", entityId: rejectedId, action: "UPDATE", actorId: manager.id },
    });
    expect(audit).not.toBeNull();
  });

  it("a lead that is not rejected cannot be restored", async () => {
    expect(await code(restoreRejectedLead(manager, rejectedId))).toBe("CONFLICT");
  });

  it("an unknown lead is not found", async () => {
    expect(await code(restoreRejectedLead(manager, "nope"))).toBe("NOT_FOUND");
  });
});
