import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { createRateLimiter } from "@/modules/pipeline/intake/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import type { Transport } from "@/lib/narrative-client";

import { draftPublicPage, savePublicPage, submitPublicPage } from "./mutations";
import { getPublicPage, listPublicPages } from "./queries";
import { DEFAULT_FIELDS } from "./types";

// E21-12: public forms and booking pages, against a real database, in two organisations.
const TAG = `pp${Date.now().toString(36)}`;
// Monday 7 December 2026, 08:00 in Lusaka.
const NOW = new Date("2026-12-07T06:00:00Z");
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let otherAdmin: SessionUser;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};
const sent: HttpRequest[] = [];
const http: HttpClient = async (req) => {
  sent.push(req);
  return { status: 200, body: { messageId: `${TAG}-${sent.length}` } };
};
const opts = (key = "1.1.1.1") => ({
  clientKey: key,
  now: NOW,
  limiter: createRateLimiter({ limit: 50, windowMs: 60_000 }),
  sendDeps: { config, http },
});
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const form = {
  kind: "FORM",
  slug: "trial-day",
  title: "Trial day",
  fields: [...DEFAULT_FIELDS, { key: "age", label: "Age group", type: "TEXT", required: true }],
  consentText: "Send me club news",
  thankYou: "Thanks, we'll be in touch.",
};

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}b`);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  otherAdmin = await other.user("admin", "ADMIN");
});

afterAll(async () => {
  await org.remove();
  await other.remove();
  await db.$disconnect();
});

describe("saving pages (E21-12)", () => {
  it("lets an admin save a form, and refuses a rep", async () => {
    const page = await savePublicPage(admin, form);
    expect(page).toMatchObject({ slug: "trial-day", kind: "FORM", active: true });
    expect((await caught(savePublicPage(rep, { ...form, slug: "x1" }))).code).toBe("FORBIDDEN");
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "PublicPage", entityId: page.id },
    });
    expect(audit?.action).toBe("CREATE");
  });

  it("refuses a second page at the same address, and an owner from another organisation", async () => {
    expect((await caught(savePublicPage(admin, form))).fields).toEqual({
      slug: "Another page already uses this address.",
    });
    const err = await caught(
      savePublicPage(admin, {
        ...form,
        kind: "BOOKING",
        slug: "book",
        minutes: 60,
        ownerIds: [otherAdmin.id],
        weekdays: [1],
        startMinute: 480,
        endMinute: 600,
      }),
    );
    expect(err.fields).toEqual({ ownerIds: "Pick people in your organisation." });
  });
});

describe("sending a form (E21-12)", () => {
  it("makes a lead with the answers, records consent, and counts the send", async () => {
    const res = await submitPublicPage(
      org.slug,
      "trial-day",
      { answers: { name: "Ada Banda", email: `ada@${TAG}.zm`, age: "U12" }, consent: true },
      opts(),
    );
    expect(res).toEqual({ ok: true, message: "Thanks, we'll be in touch." });
    const lead = await org.db.lead.findFirstOrThrow({ where: { email: `ada@${TAG}.zm` } });
    expect(lead).toMatchObject({
      contactName: "Ada Banda",
      channel: "WEB_FORM",
      lawfulBasis: "ASKED_US",
      campaign: "Trial day",
    });
    expect(lead.notes).toContain("Age group: U12");
    expect(lead.intake).toMatchObject({
      page: "trial-day",
      consent: { given: true, text: "Send me club news" },
    });
    expect(
      (await org.db.publicPage.findFirstOrThrow({ where: { slug: "trial-day" } })).submissions,
    ).toBe(1);
  });

  it("says which answers are wrong and stores nothing", async () => {
    const res = await submitPublicPage(
      org.slug,
      "trial-day",
      { answers: { name: "", email: "x" } },
      opts(),
    );
    expect(res).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(res.ok === false && res.fields).toEqual({
      name: "Fill in your name.",
      email: "Enter an email address like name@company.com.",
      age: "Fill in age group.",
    });
  });

  it("does not record consent for someone on the do-not-contact list, nor make a lead", async () => {
    await org.db.doNotContact.create({ data: { kind: "EMAIL", value: `stop@${TAG}.zm` } });
    const res = await submitPublicPage(
      org.slug,
      "trial-day",
      { answers: { name: "Stop", email: `stop@${TAG}.zm`, age: "U9" }, consent: true },
      opts(),
    );
    expect(res.ok).toBe(true);
    expect(await org.db.lead.count({ where: { email: `stop@${TAG}.zm` } })).toBe(0);
  });

  it("sends the thank-you text by email and by SMS, to whatever was given", async () => {
    await submitPublicPage(
      org.slug,
      "trial-day",
      { answers: { name: "Tia", email: `tia@${TAG}.zm`, age: "U9" } },
      opts(),
    );
    const mail = sent.find((r) => JSON.stringify(r.body).includes(`tia@${TAG}.zm`));
    // The email goes out in the branded HTML layout (#270), which escapes the apostrophe.
    expect(JSON.stringify(mail?.body)).toContain("Thanks, we&#39;ll be in touch.");

    await savePublicPage(admin, {
      ...form,
      slug: "call-me",
      consentText: "",
      fields: [
        { key: "name", label: "Your name", type: "TEXT", required: true },
        { key: "phone", label: "Phone", type: "PHONE", required: true },
      ],
    });
    await submitPublicPage(
      org.slug,
      "call-me",
      { answers: { name: "Sam", phone: "+260971234567" } },
      opts(),
    );
    const sms = sent.find((r) => JSON.stringify(r.body).includes("971234567"));
    expect(JSON.stringify(sms?.body)).toContain("Thanks, we'll be in touch.");
  });

  it("sends nothing to someone on the do-not-contact list", async () => {
    expect(sent.some((r) => JSON.stringify(r.body).includes(`stop@${TAG}.zm`))).toBe(false);
  });

  it("rate limits a caller, ignores a filled honeypot, and hides another organisation's page", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    const body = { answers: { name: "Bot" }, website: "spam" };
    expect((await submitPublicPage(org.slug, "trial-day", body, { ...opts(), limiter })).ok).toBe(
      true,
    );
    expect(
      await submitPublicPage(org.slug, "trial-day", body, { ...opts(), limiter }),
    ).toMatchObject({ code: "RATE_LIMITED" });
    expect(await org.db.lead.count({ where: { contactName: "Bot" } })).toBe(0);
    expect(await submitPublicPage(other.slug, "trial-day", { answers: {} }, opts())).toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await getPublicPage(other.slug, "trial-day", NOW)).toBeNull();
  });
});

describe("booking a time (E21-12)", () => {
  const booking = () => ({
    ...form,
    kind: "BOOKING",
    slug: "book-a-session",
    title: "Coaching session",
    minutes: 60,
    ownerIds: [admin.id, rep.id],
    weekdays: [1],
    startMinute: 9 * 60,
    endMinute: 11 * 60,
  });

  it("offers open slots and books one: a Booking, a task for the host, and a confirmation email", async () => {
    await savePublicPage(admin, booking());
    const view = await getPublicPage(org.slug, "book-a-session", NOW);
    expect(view?.slots.map((s) => s.startsAt.toISOString()).slice(0, 2)).toEqual([
      "2026-12-07T07:00:00.000Z",
      "2026-12-07T08:00:00.000Z",
    ]);
    const startsAt = "2026-12-07T07:00:00.000Z";
    const res = await submitPublicPage(
      org.slug,
      "book-a-session",
      { answers: { name: "Ben Phiri", email: `ben@${TAG}.zm`, age: "U14" }, startsAt },
      opts(),
    );
    expect(res).toMatchObject({ ok: true, startsAt });
    expect(res.ok && res.message).toContain("Booked for");
    const b = await org.db.booking.findFirstOrThrow({ where: { email: `ben@${TAG}.zm` } });
    expect(b).toMatchObject({ startsAt: new Date(startsAt), status: "CONFIRMED" });
    expect(b.leadId).not.toBeNull();
    const task = await org.db.task.findFirstOrThrow({ where: { leadId: b.leadId } });
    expect(task).toMatchObject({ kind: "MEETING", ownerId: b.hostId, dueAt: new Date(startsAt) });
    const mail = sent.find((r) => JSON.stringify(r.body).includes(`ben@${TAG}.zm`));
    expect(JSON.stringify(mail?.body)).toContain("Coaching session");
  });

  it("gives the next visitor the other owner, then refuses a time nobody has free", async () => {
    const startsAt = "2026-12-07T07:00:00.000Z";
    const second = await submitPublicPage(
      org.slug,
      "book-a-session",
      { answers: { name: "Cy", email: `cy@${TAG}.zm`, age: "U9" }, startsAt },
      opts(),
    );
    expect(second.ok).toBe(true);
    const hosts = await org.db.booking.findMany({
      where: { startsAt: new Date(startsAt) },
      select: { hostId: true },
    });
    expect(new Set(hosts.map((h) => h.hostId)).size).toBe(2);
    expect(
      await submitPublicPage(
        org.slug,
        "book-a-session",
        { answers: { name: "Di", email: `di@${TAG}.zm`, age: "U9" }, startsAt },
        opts(),
      ),
    ).toMatchObject({ ok: false, code: "TAKEN" });
  });

  it("books without a confirmation for someone on the do-not-contact list", async () => {
    const before = sent.length;
    const res = await submitPublicPage(
      org.slug,
      "book-a-session",
      {
        answers: { name: "Stop", email: `stop@${TAG}.zm`, age: "U9" },
        startsAt: "2026-12-07T08:00:00.000Z",
      },
      opts(),
    );
    expect(res.ok).toBe(true);
    expect(await org.db.booking.count({ where: { email: `stop@${TAG}.zm` } })).toBe(1);
    expect(sent.length).toBe(before);
  });

  it("lists pages and bookings only for the admin's own organisation", async () => {
    const mine = await listPublicPages(admin, NOW);
    expect(mine.pages.map((p) => p.slug)).toEqual(["trial-day", "call-me", "book-a-session"]);
    expect(mine.bookings.length).toBe(3);
    const theirs = await listPublicPages(otherAdmin, NOW);
    expect(theirs).toMatchObject({ pages: [], bookings: [] });
  });
});

// Draft a form with Brutus: saves nothing, falls back to the template, admins only.
describe("drafting a form with Brutus", () => {
  const env = { url: "https://brutus.test", apiKey: "test-key" };
  const brutus =
    (text: string): Transport =>
    async () => ({
      status: 200,
      body: { success: true, data: { text }, metadata: { model: "fake" } },
    });
  const reply = JSON.stringify({
    title: "Expo stand",
    intro: "Leave your details.",
    fields: [
      { key: "name", label: "Your name", type: "TEXT", required: true },
      { key: "email", label: "Work email", type: "EMAIL", required: true },
      { key: "racks", label: "Racks needed", type: "TEXT", required: false },
    ],
    consentText: null,
    thankYou: "Thanks!",
  });
  const quiet = { env, warn: () => {} };

  it("returns Brutus's draft and saves no page", async () => {
    const pages = await org.db.publicPage.count();
    const r = await draftPublicPage(
      admin,
      { purpose: `Stand at the expo ${TAG}` },
      { ...quiet, transport: brutus(reply) },
    );
    expect(r.source).toBe("ai");
    expect(r.draft.title).toBe("Expo stand");
    expect(r.draft.fields.map((f) => f.key)).toEqual(["name", "email", "racks"]);
    expect(await org.db.publicPage.count()).toBe(pages);
  });

  it("uses the template when Brutus sends something that is not a form", async () => {
    const r = await draftPublicPage(
      admin,
      { purpose: `Newsletter sign-up ${TAG}` },
      { ...quiet, transport: brutus("Sorry, I can't do that.") },
    );
    expect(r.source).toBe("template");
    expect(r.draft.fields.map((f) => f.key)).toEqual(["name", "email"]);
  });

  it("uses the template on a plan without Brutus, without calling it", async () => {
    await db.organisation.update({ where: { id: org.id }, data: { plan: "STARTER" } });
    let called = false;
    try {
      const r = await draftPublicPage(
        admin,
        { purpose: `Book a demo ${TAG}` },
        {
          ...quiet,
          transport: async () => {
            called = true;
            return { status: 200, body: { success: true, data: { text: reply } } };
          },
        },
      );
      expect(r.source).toBe("template");
      expect(called).toBe(false);
    } finally {
      await db.organisation.update({ where: { id: org.id }, data: { plan: "ENTERPRISE" } });
    }
  });

  it("refuses a rep and a purpose that says nothing", async () => {
    expect((await caught(draftPublicPage(rep, { purpose: "Stand at the expo" }, quiet))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(draftPublicPage(admin, { purpose: "x" }, quiet))).code).toBe("VALIDATION");
  });
});
