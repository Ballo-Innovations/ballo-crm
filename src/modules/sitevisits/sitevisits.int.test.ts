import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { createRateLimiter } from "@/modules/integrations/email-inbound/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  claimFromIntake,
  claimVisitor,
  purgeOldVisits,
  recordPageView,
  saveSiteTracking,
} from "./mutations";
import { getSiteTracking, scriptForKey, visitsFor } from "./queries";

// E17-06 against a real database: the script's endpoint stores page views for the organisation
// its key names and nobody else; a visitor becomes known through a tracked link or a form; a
// known person's return to a high-intent page tells their owner; Do Not Track, the off switch
// and the do-not-contact list all stop storage; a wrong key stores nothing.
const TAG = `sv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let outsider: SessionUser;
let key: string;
let otherKey: string;

let n = 0;
const visitor = () => {
  n += 1;
  return `${TAG}visitor${String(n).padStart(8, "0")}`.padEnd(24, "0");
};
const limiters = () => ({
  caller: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
  site: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
});
const view = (body: Record<string, unknown>, opts: { now?: Date; doNotTrack?: boolean } = {}) =>
  recordPageView(body, {
    clientKey: "test",
    doNotTrack: opts.doNotTrack ?? false,
    now: opts.now,
    limiters: limiters(),
  });

async function lead(o: TestOrg, ownerId: string | null, email?: string) {
  n += 1;
  return o.db.lead.create({
    data: {
      company: `${TAG} Company ${n}`,
      contactName: `Visitor ${n}`,
      ownerId,
      email: email ?? null,
      status: "NEW",
    },
    select: { id: true },
  });
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("admin", "ADMIN", null);
  rep = await org.user("rep", "REP", null);
  rep2 = await org.user("rep2", "REP", null);
  outsider = await other.user("out", "ADMIN", null);
  key = (
    await saveSiteTracking(admin, { enabled: true, consentBanner: false, highIntent: ["pricing/"] })
  ).siteKey!;
  otherKey = (
    await saveSiteTracking(outsider, { enabled: true, consentBanner: true, highIntent: [] })
  ).siteKey!;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("the settings", () => {
  it("only an admin may change them", async () => {
    await expect(
      saveSiteTracking(rep, { enabled: false, consentBanner: false, highIntent: [] }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getSiteTracking(rep)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("gives each organisation its own key, cleans the pages and keeps the key on a later save", async () => {
    expect(key).toMatch(/^bs_/);
    expect(otherKey).not.toBe(key);
    const view0 = await getSiteTracking(admin);
    expect(view0.enabled).toBe(true);
    expect(view0.highIntent).toEqual(["/pricing"]);
    expect(view0.snippet).toContain(`/t.js?k=${key}`);
    const again = await saveSiteTracking(admin, {
      enabled: true,
      consentBanner: false,
      highIntent: ["/pricing", "/pricing"],
    });
    expect(again.siteKey).toBe(key);
    expect(again.highIntent).toEqual(["/pricing"]);
  });

  it("writes an audit row without the key itself", async () => {
    const rows = await org.db.auditLog.findMany({
      where: { entity: "Organisation", entityId: org.id, action: "UPDATE" },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(key);
  });

  it("serves the script for a real key only, with that organisation's banner setting", async () => {
    expect(await scriptForKey(key)).toContain('"c":false');
    expect(await scriptForKey(otherKey)).toContain('"c":true');
    expect(await scriptForKey("bs_not_a_real_key")).toBeNull();
  });
});

describe("a page view", () => {
  it("is stored for the organisation its key names, as a path with no query string", async () => {
    const v = visitor();
    const res = await view({
      k: key,
      v,
      p: "/products/fibre?email=someone@example.com",
      t: "Fibre",
      r: "https://www.search.example/results?q=fibre",
      h: "shop.example",
    });
    expect(res).toEqual({ ok: true, stored: true });
    const row = await org.db.siteVisitor.findFirstOrThrow({
      where: { visitorKey: v },
      include: { views: true },
    });
    expect(row.leadId).toBeNull();
    expect(row.views).toHaveLength(1);
    expect(row.views[0]).toMatchObject({
      path: "/products/fibre",
      title: "Fibre",
      referrerHost: "search.example",
      highIntent: false,
    });
    // Nothing reaches the other organisation.
    expect(await other.db.siteVisitor.count({ where: { visitorKey: v } })).toBe(0);
  });

  it("refuses a wrong key and stores nothing", async () => {
    const v = visitor();
    expect(await view({ k: "bs_wrong_key_value", v, p: "/" })).toEqual({
      ok: false,
      code: "UNKNOWN_KEY",
    });
    expect(await platformDb.siteVisitor.count({ where: { visitorKey: v } })).toBe(0);
  });

  it("refuses a malformed body", async () => {
    expect(await view({ k: key, v: "short", p: "/" })).toMatchObject({
      ok: false,
      code: "INVALID",
    });
    expect(await view({ k: key, v: visitor(), p: "not a path" })).toMatchObject({
      ok: false,
      code: "INVALID",
    });
    expect(await view("nonsense" as unknown as Record<string, unknown>)).toMatchObject({
      ok: false,
      code: "INVALID",
    });
  });

  it("is dropped for a browser that asks not to be tracked", async () => {
    const v = visitor();
    expect(await view({ k: key, v, p: "/" }, { doNotTrack: true })).toEqual({
      ok: true,
      stored: false,
    });
    expect(await org.db.siteVisitor.count({ where: { visitorKey: v } })).toBe(0);
  });

  it("is rate limited per caller", async () => {
    const tight = {
      caller: createRateLimiter({ limit: 1, windowMs: 60_000 }),
      site: createRateLimiter({ limit: 1000, windowMs: 60_000 }),
    };
    const send = () =>
      recordPageView(
        { k: key, v: visitor(), p: "/" },
        { clientKey: "one-caller", doNotTrack: false, limiters: tight },
      );
    expect((await send()).ok).toBe(true);
    expect(await send()).toMatchObject({ ok: false, code: "RATE_LIMITED" });
  });

  it("is dropped while tracking is switched off", async () => {
    await saveSiteTracking(outsider, { enabled: false, consentBanner: true, highIntent: [] });
    const v = visitor();
    expect(await view({ k: otherKey, v, p: "/" })).toEqual({ ok: true, stored: false });
    expect(await other.db.siteVisitor.count({ where: { visitorKey: v } })).toBe(0);
    expect(await scriptForKey(otherKey)).not.toContain("api/v1/track");
  });
});

describe("a known visitor", () => {
  it("becomes known through a tracked link, and the visits show on the lead", async () => {
    const l = await lead(org, rep.id);
    const code = `${TAG}link1`;
    await org.db.trackedLink.create({
      data: { code, targetUrl: "https://shop.example/", leadId: l.id },
    });
    const v = visitor();
    const day1 = new Date("2026-12-10T09:00:00Z");
    await view({ k: key, v, p: "/" }, { now: day1 });
    await view(
      { k: key, v, p: "/products", ref: code },
      { now: new Date(day1.getTime() + 60_000) },
    );
    const row = await org.db.siteVisitor.findFirstOrThrow({ where: { visitorKey: v } });
    expect(row.leadId).toBe(l.id);

    const visits = await visitsFor(rep, { leadId: l.id }, new Date("2026-12-11T00:00:00Z"));
    // The anonymous view before the link counts too: it was the same browser.
    expect(visits?.sessions).toHaveLength(1);
    expect(visits?.sessions[0]!.views.map((x) => x.path)).toEqual(["/", "/products"]);
    expect(visits?.recentViews).toBe(2);
  });

  it("ignores a tracked link from another organisation", async () => {
    const theirs = await lead(other, outsider.id);
    const code = `${TAG}link2`;
    await other.db.trackedLink.create({
      data: { code, targetUrl: "https://else.example/", leadId: theirs.id },
    });
    const v = visitor();
    await view({ k: key, v, p: "/", ref: code });
    const row = await org.db.siteVisitor.findFirstOrThrow({ where: { visitorKey: v } });
    expect(row.leadId).toBeNull();
    expect(row.contactId).toBeNull();
  });

  it("tells the owner when they come back to a high-intent page, once a day", async () => {
    const l = await lead(org, rep.id);
    const v = visitor();
    const day1 = new Date("2026-12-01T09:00:00Z");
    await view({ k: key, v, p: "/pricing" }, { now: day1 });
    expect(await claimVisitor(org.id, v, { leadId: l.id }, day1)).toBe(true);
    const bell = () =>
      org.db.notification.findMany({ where: { userId: rep.id, href: `/leads?open=${l.id}` } });
    // The first visit was before we knew them: no alert.
    expect(await bell()).toHaveLength(0);

    const day2 = new Date("2026-12-02T10:00:00Z");
    await view({ k: key, v, p: "/about" }, { now: day2 });
    expect(await bell()).toHaveLength(0);
    const day3 = new Date("2026-12-03T10:00:00Z");
    await view({ k: key, v, p: "/pricing/enterprise" }, { now: day3 });
    const told = await bell();
    expect(told).toHaveLength(1);
    expect(told[0]!.title).toContain("is back on your website");
    expect(told[0]!.body).toContain("/pricing/enterprise");

    // Later the same day, a new visit to the same page: not told again.
    await view({ k: key, v, p: "/pricing" }, { now: new Date(day3.getTime() + 3 * 3_600_000) });
    expect(await bell()).toHaveLength(1);
  });

  it("is tied to the lead a form made, and a browser already tied stays where it is", async () => {
    const first = await lead(org, rep.id);
    const second = await lead(org, rep.id);
    const v = visitor();
    await view({ k: key, v, p: "/contact" });
    expect(await claimFromIntake(org.id, v, { kind: "CREATED", leadId: first.id })).toBe(true);
    expect(await claimFromIntake(org.id, v, { kind: "CREATED", leadId: second.id })).toBe(false);
    expect(await claimFromIntake(org.id, v, { kind: "SUPPRESSED" })).toBe(false);
    expect(await claimVisitor(org.id, "not a key", { leadId: first.id })).toBe(false);
    const row = await org.db.siteVisitor.findFirstOrThrow({ where: { visitorKey: v } });
    expect(row.leadId).toBe(first.id);
  });

  it("is not tracked once on the do-not-contact list", async () => {
    const email = `${TAG}-dnc@example.com`;
    const l = await lead(org, rep.id, email);
    const v = visitor();
    await view({ k: key, v, p: "/" });
    await claimVisitor(org.id, v, { leadId: l.id });
    const before = await org.db.pageView.count({ where: { visitor: { visitorKey: v } } });
    await org.db.doNotContact.create({ data: { kind: "EMAIL", value: email } });
    expect(await view({ k: key, v, p: "/pricing" })).toEqual({ ok: true, stored: false });
    expect(await org.db.pageView.count({ where: { visitor: { visitorKey: v } } })).toBe(before);
    // And a listed person is never tied to a new browser.
    expect(await claimVisitor(org.id, visitor(), { leadId: l.id })).toBe(false);
  });
});

describe("who sees visits", () => {
  it("a rep sees visits only for a lead they may open; another organisation sees none", async () => {
    const l = await lead(org, rep.id);
    const v = visitor();
    await view({ k: key, v, p: "/" });
    await claimVisitor(org.id, v, { leadId: l.id });
    expect((await visitsFor(rep, { leadId: l.id }))?.sessions).toHaveLength(1);
    expect(await visitsFor(rep2, { leadId: l.id })).toBeNull();
    expect((await visitsFor(admin, { leadId: l.id }))?.sessions).toHaveLength(1);
    expect(await visitsFor(outsider, { leadId: l.id })).toBeNull();
  });

  it("anonymous visitors are only counts", async () => {
    const counts = (await getSiteTracking(admin)).counts;
    expect(counts.visitors).toBe(counts.known + counts.anonymous);
    expect(counts.anonymous).toBeGreaterThan(0);
    expect(counts.known).toBeGreaterThan(0);
  });
});

describe("retention", () => {
  it("removes views past the retention period and visitors left with none", async () => {
    const v = visitor();
    const old = new Date("2025-01-01T00:00:00Z");
    await view({ k: key, v, p: "/" }, { now: old });
    const fresh = visitor();
    await view({ k: key, v: fresh, p: "/" });
    const out = await purgeOldVisits(org.id, new Date());
    expect(out.views).toBeGreaterThanOrEqual(1);
    expect(await org.db.siteVisitor.count({ where: { visitorKey: v } })).toBe(0);
    expect(await org.db.siteVisitor.count({ where: { visitorKey: fresh } })).toBe(1);
  });
});
