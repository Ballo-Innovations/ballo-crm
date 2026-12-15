import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, HttpRequest } from "@/modules/integrations/types";
import { createLead, updateLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  DIGEST_JOB,
  alertLeadOwner,
  digestFacts,
  saveAlertPreferences,
  sendDueAlertBatches,
  sendDueDigest,
  type AlertDeps,
} from "./mutations";
import { getAlertPreferences } from "./queries";

// E13-48 against a real database: a lead's owner is told in the bell and by email, GOLD leads
// and messages at once and the rest in the quarter-hour's batch; a person can turn their own
// emails off; managers and admins get one digest a day at 08:00 organisation time; a failed
// email is recorded and stops nothing; nothing crosses between organisations.
const TAG = `la${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const BASE = "https://crm.test";

let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let outsider: SessionUser;

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock.test",
  balloads: { appEnv: "local" },
};

function mailbox(opts: { fail?: boolean } = {}) {
  const sent: { to: string; subject: string; text: string }[] = [];
  const calls: HttpRequest[] = [];
  const http: HttpClient = async (req) => {
    calls.push(req);
    if (opts.fail) return { status: 503, body: { detail: "Email is down." } };
    const body = (req.body ?? {}) as Record<string, unknown>;
    sent.push({
      to: String((body.recipients as unknown[] | undefined)?.[0] ?? ""),
      subject: String(body.subject ?? ""),
      text: JSON.stringify(body),
    });
    return { status: 200, body: { messageId: `${TAG}-${calls.length}` } };
  };
  const deps: AlertDeps = { registry: { config, http }, baseUrl: BASE };
  return { sent, calls, deps };
}

let n = 0;
async function lead(
  o: TestOrg,
  data: { ownerId?: string | null; grade?: "GOLD" | "SILVER" | null; status?: "NEW" | "SUGGESTED" },
  more: { createdAt?: Date; firstTouchAt?: Date | null } = {},
) {
  n += 1;
  return o.db.lead.create({
    data: {
      company: `${TAG} Company ${n}`,
      contactName: `Contact ${n}`,
      ownerId: data.ownerId ?? null,
      grade: data.grade ?? null,
      status: data.status ?? "NEW",
      ...more,
    },
    select: { id: true, company: true },
  });
}

const bellFor = (o: TestOrg, userId: string, leadId: string) =>
  o.db.notification.findMany({ where: { userId, href: `/leads?open=${leadId}` } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("admin", "ADMIN", null);
  manager = await org.user("mgr", "MANAGER", null);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  rep2 = await org.user("rep2", "REP", `${TAG}-a`);
  outsider = await other.user("out", "MANAGER", null);
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("alerting a lead's owner", () => {
  it("emails a GOLD lead at once and shows it in the bell", async () => {
    const box = mailbox();
    const l = await lead(org, { ownerId: rep.id, grade: "GOLD" });
    const out = await alertLeadOwner(
      org.id,
      { leadId: l.id, reason: "NEW", actorId: null, bell: true },
      box.deps,
    );
    expect(out).toEqual({ alerted: true, userId: rep.id, email: "sent" });
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]?.to).toBe(rep.email);
    expect(box.sent[0]?.subject).toBe(`Gold lead: ${l.company}`);
    expect(box.sent[0]?.text).toContain(`${BASE}/leads?open=${l.id}`);
    expect(await bellFor(org, rep.id, l.id)).toHaveLength(1);
    const row = await org.db.leadAlert.findFirstOrThrow({ where: { leadId: l.id } });
    expect(row).toMatchObject({ urgent: true, failure: null });
    expect(row.sentAt).not.toBeNull();
  });

  it("emails a customer's message at once", async () => {
    const box = mailbox();
    const l = await lead(org, { ownerId: rep.id });
    const out = await alertLeadOwner(
      org.id,
      { leadId: l.id, reason: "MESSAGE", actorId: null, bell: true },
      box.deps,
    );
    expect(out).toMatchObject({ alerted: true, email: "sent" });
    expect(box.sent[0]?.subject).toBe(`New message from ${l.company}`);
    const [bell] = await bellFor(org, rep.id, l.id);
    expect(bell?.kind).toBe("MESSAGE_RECEIVED");
  });

  it("queues an ordinary lead for the quarter-hour and sends nothing yet", async () => {
    const box = mailbox();
    const l = await lead(org, { ownerId: rep.id, grade: "SILVER" });
    const out = await alertLeadOwner(
      org.id,
      { leadId: l.id, reason: "ASSIGNED", actorId: manager.id, bell: true },
      box.deps,
      new Date("2026-12-07T09:02:00Z"),
    );
    expect(out).toMatchObject({ alerted: true, email: "queued" });
    expect(box.calls).toHaveLength(0);
    expect(await bellFor(org, rep.id, l.id)).toHaveLength(1);
    const row = await org.db.leadAlert.findFirstOrThrow({ where: { leadId: l.id } });
    expect(row.sentAt).toBeNull();
  });

  it("tells nobody about a lead with no owner, or about a person's own action", async () => {
    const box = mailbox();
    const pool = await lead(org, { ownerId: null, grade: "GOLD" });
    expect(
      await alertLeadOwner(
        org.id,
        { leadId: pool.id, reason: "NEW", actorId: null, bell: true },
        box.deps,
      ),
    ).toEqual({ alerted: false, reason: "NO_OWNER" });
    const own = await lead(org, { ownerId: rep.id, grade: "GOLD" });
    expect(
      await alertLeadOwner(
        org.id,
        { leadId: own.id, reason: "NEW", actorId: rep.id, bell: true },
        box.deps,
      ),
    ).toEqual({ alerted: false, reason: "OWN_ACTION" });
    expect(box.calls).toHaveLength(0);
    expect(await bellFor(org, rep.id, own.id)).toHaveLength(0);
  });

  it("does not write a second bell row when the caller has written one", async () => {
    const box = mailbox();
    const l = await lead(org, { ownerId: rep.id, grade: "GOLD" });
    await alertLeadOwner(
      org.id,
      { leadId: l.id, reason: "NEW", actorId: null, bell: false },
      box.deps,
    );
    expect(await bellFor(org, rep.id, l.id)).toHaveLength(0);
    expect(box.sent).toHaveLength(1);
  });

  it("records a failed email and still returns", async () => {
    const box = mailbox({ fail: true });
    const l = await lead(org, { ownerId: rep.id, grade: "GOLD" });
    const out = await alertLeadOwner(
      org.id,
      { leadId: l.id, reason: "NEW", actorId: null, bell: true },
      box.deps,
    );
    expect(out).toMatchObject({ alerted: true, email: "failed" });
    const row = await org.db.leadAlert.findFirstOrThrow({ where: { leadId: l.id } });
    expect(row.failure).toBeTruthy();
    // The bell still has it.
    expect(await bellFor(org, rep.id, l.id)).toHaveLength(1);
  });

  it("cannot reach a lead in another organisation", async () => {
    const box = mailbox();
    const l = await lead(org, { ownerId: rep.id, grade: "GOLD" });
    expect(
      await alertLeadOwner(
        other.id,
        { leadId: l.id, reason: "NEW", actorId: null, bell: true },
        box.deps,
      ),
    ).toEqual({ alerted: false, reason: "NO_LEAD" });
    expect(box.calls).toHaveLength(0);
  });
});

describe("leads made and assigned in the app", () => {
  const input = (over: Record<string, string> = {}) => ({
    company: `${TAG} Kafue Valley Foods`,
    contactName: "Ruth Phiri",
    email: "ruth@kafuevalley.example",
    phone: "097 712 3456",
    sector: "RETAIL",
    source: "Website",
    status: "NEW",
    notes: "",
    ...over,
  });

  it("a lead a manager makes for a rep reaches the rep: bell now, email with the batch", async () => {
    const made = await createLead(manager, input({ ownerId: rep2.id }));
    expect(made.ownerId).toBe(rep2.id);
    expect(await bellFor(org, rep2.id, made.id)).toHaveLength(1);
    const queued = await org.db.leadAlert.findMany({ where: { leadId: made.id } });
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ userId: rep2.id, reason: "NEW", sentAt: null });
  });

  it("a rep's own new lead alerts nobody", async () => {
    const made = await createLead(rep2, input({ company: `${TAG} Own Lead` }));
    expect(await org.db.leadAlert.count({ where: { leadId: made.id } })).toBe(0);
    expect(await bellFor(org, rep2.id, made.id)).toHaveLength(0);
  });

  it("giving a lead to someone else alerts the new owner", async () => {
    const made = await createLead(rep2, input({ company: `${TAG} Handed Over` }));
    await updateLead(manager, made.id, input({ company: `${TAG} Handed Over`, ownerId: rep.id }));
    const queued = await org.db.leadAlert.findMany({ where: { leadId: made.id } });
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ userId: rep.id, reason: "ASSIGNED" });
    expect(await bellFor(org, rep.id, made.id)).toHaveLength(1);
  });

  it("editing a lead without changing its owner alerts nobody", async () => {
    const made = await createLead(rep2, input({ company: `${TAG} Just Edited` }));
    await updateLead(manager, made.id, input({ company: `${TAG} Just Edited`, notes: "Called." }));
    expect(await org.db.leadAlert.count({ where: { leadId: made.id } })).toBe(0);
  });
});

describe("the quarter-hour batch", () => {
  it("sends one email per person with every lead queued for them, once", async () => {
    const b = await createTestOrg(`${TAG}b`);
    try {
      const owner = await b.user("own", "REP", null);
      const second = await b.user("sec", "REP", null);
      const box = mailbox();
      const queuedAt = new Date("2026-12-07T09:02:00Z");
      const l1 = await lead(b, { ownerId: owner.id });
      const l2 = await lead(b, { ownerId: owner.id });
      const l3 = await lead(b, { ownerId: second.id });
      for (const [l, u] of [
        [l1, owner],
        [l2, owner],
        [l3, second],
      ] as const) {
        await alertLeadOwner(
          b.id,
          { leadId: l.id, reason: "ASSIGNED", actorId: null, bell: true },
          box.deps,
          queuedAt,
        );
        expect(u.id).toBeTruthy();
      }
      // Still inside the quarter-hour: nothing goes.
      expect(await sendDueAlertBatches(b.id, new Date("2026-12-07T09:14:00Z"), box.deps)).toBe(0);
      expect(box.sent).toHaveLength(0);

      expect(await sendDueAlertBatches(b.id, new Date("2026-12-07T09:15:00Z"), box.deps)).toBe(2);
      const mine = box.sent.find((m) => m.to === owner.email);
      expect(mine?.subject).toBe("2 leads need you");
      expect(mine?.text).toContain(l1.company);
      expect(mine?.text).toContain(l2.company);
      expect(mine?.text).not.toContain(l3.company);
      expect(box.sent.find((m) => m.to === second.email)?.subject).toBe(`New lead: ${l3.company}`);

      // A second tick sends nothing more.
      expect(await sendDueAlertBatches(b.id, new Date("2026-12-07T09:20:00Z"), box.deps)).toBe(0);
      expect(box.sent).toHaveLength(2);
      expect(await b.db.leadAlert.count({ where: { sentAt: null } })).toBe(0);
    } finally {
      await b.remove();
    }
  });

  it("leaves out a lead that has since gone to someone else, and closes a failed send", async () => {
    const b = await createTestOrg(`${TAG}c`);
    try {
      const owner = await b.user("own", "REP", null);
      const second = await b.user("sec", "REP", null);
      const queuedAt = new Date("2026-12-07T10:02:00Z");
      const moved = await lead(b, { ownerId: owner.id });
      await alertLeadOwner(
        b.id,
        { leadId: moved.id, reason: "ASSIGNED", actorId: null, bell: false },
        {},
        queuedAt,
      );
      await b.db.lead.update({ where: { id: moved.id }, data: { ownerId: second.id } });
      const ok = mailbox();
      expect(await sendDueAlertBatches(b.id, new Date("2026-12-07T10:15:00Z"), ok.deps)).toBe(0);
      expect(ok.calls).toHaveLength(0);
      expect((await b.db.leadAlert.findFirstOrThrow({ where: { leadId: moved.id } })).failure).toBe(
        "no longer theirs",
      );

      const kept = await lead(b, { ownerId: owner.id });
      await alertLeadOwner(
        b.id,
        { leadId: kept.id, reason: "ASSIGNED", actorId: null, bell: false },
        {},
        queuedAt,
      );
      const down = mailbox({ fail: true });
      expect(await sendDueAlertBatches(b.id, new Date("2026-12-07T10:15:00Z"), down.deps)).toBe(0);
      const row = await b.db.leadAlert.findFirstOrThrow({ where: { leadId: kept.id } });
      expect(row.sentAt).not.toBeNull();
      expect(row.failure).toBeTruthy();
    } finally {
      await b.remove();
    }
  });
});

describe("a person's own choices", () => {
  it("are on by default, and the digest is offered to managers and admins only", async () => {
    expect(await getAlertPreferences(rep)).toMatchObject({
      leadAlertEmail: true,
      leadDigest: true,
      digestOffered: false,
      email: rep.email,
    });
    expect((await getAlertPreferences(manager)).digestOffered).toBe(true);
    expect((await getAlertPreferences(admin)).digestOffered).toBe(true);
  });

  it("turning lead emails off keeps the bell and stops the email, for that person only", async () => {
    const b = await createTestOrg(`${TAG}d`);
    try {
      const quiet = await b.user("quiet", "REP", null);
      const loud = await b.user("loud", "REP", null);
      expect(
        await saveAlertPreferences(quiet, { leadAlertEmail: false, leadDigest: true }),
      ).toEqual({ leadAlertEmail: false, leadDigest: true });
      expect((await getAlertPreferences(quiet)).leadAlertEmail).toBe(false);
      expect((await getAlertPreferences(loud)).leadAlertEmail).toBe(true);
      const audit = await b.db.auditLog.findFirst({
        where: { entity: "Membership", action: "UPDATE", actorId: quiet.id },
      });
      expect(audit).not.toBeNull();

      const box = mailbox();
      const l = await lead(b, { ownerId: quiet.id, grade: "GOLD" });
      const out = await alertLeadOwner(
        b.id,
        { leadId: l.id, reason: "NEW", actorId: null, bell: true },
        box.deps,
      );
      expect(out).toMatchObject({ alerted: true, email: "off" });
      expect(box.calls).toHaveLength(0);
      expect(await bellFor(b, quiet.id, l.id)).toHaveLength(1);

      const l2 = await lead(b, { ownerId: loud.id, grade: "GOLD" });
      await alertLeadOwner(
        b.id,
        { leadId: l2.id, reason: "NEW", actorId: null, bell: true },
        box.deps,
      );
      expect(box.sent.map((m) => m.to)).toEqual([loud.email]);
    } finally {
      await b.remove();
    }
  });

  it("refuses a value that is not on or off", async () => {
    const err = (await saveAlertPreferences(rep, { leadAlertEmail: "yes", leadDigest: true }).catch(
      (e: unknown) => e,
    )) as { code?: string };
    expect(err.code).toBe("VALIDATION");
  });
});

describe("the managers' digest", () => {
  // 08:00 in Lusaka is 06:00 UTC.
  const BEFORE = new Date("2026-12-09T05:30:00Z");
  const MORNING = new Date("2026-12-09T06:05:00Z");
  const LATER = new Date("2026-12-09T06:15:00Z");
  const NEXT_DAY = new Date("2026-12-10T06:05:00Z");

  it("reports suggested leads, overdue first responses and failed sources", async () => {
    const d = await createTestOrg(`${TAG}e`);
    try {
      const boss = await d.user("boss", "ADMIN", null);
      const lead2 = await d.user("lead", "MANAGER", null);
      const off = await d.user("off", "MANAGER", null);
      const seller = await d.user("seller", "REP", null);
      await saveAlertPreferences(off, { leadAlertEmail: true, leadDigest: false });

      await lead(d, { status: "SUGGESTED" });
      await lead(d, { status: "SUGGESTED" });
      const late = await lead(
        d,
        { ownerId: seller.id },
        { createdAt: new Date("2026-12-07T06:05:00Z") },
      );
      // Answered, and too recent: neither is overdue.
      await lead(
        d,
        { ownerId: seller.id },
        {
          createdAt: new Date("2026-12-07T06:05:00Z"),
          firstTouchAt: new Date("2026-12-07T08:00:00Z"),
        },
      );
      await lead(d, { ownerId: seller.id }, { createdAt: new Date("2026-12-09T01:00:00Z") });
      await d.db.leadSource.create({
        data: { key: `${TAG}-tenders`, enabled: true, lastStatus: "FAILED" },
      });
      await d.db.leadSource.create({
        data: { key: `${TAG}-fine`, enabled: true, lastStatus: "OK" },
      });
      // Another organisation's backlog is not ours.
      await lead(other, { status: "SUGGESTED" });

      const facts = await digestFacts(d.db, MORNING);
      expect(facts.suggested).toBe(2);
      expect(facts.overdue).toEqual([{ company: late.company, ownerName: seller.name, hours: 48 }]);
      expect(facts.failedSources).toEqual([`${TAG}-tenders`]);

      const box = mailbox();
      expect(await sendDueDigest(d.id, BEFORE, box.deps)).toEqual({ sent: 0, skipped: "not due" });
      expect(box.calls).toHaveLength(0);

      expect(await sendDueDigest(d.id, MORNING, box.deps)).toEqual({ sent: 2, day: "2026-12-09" });
      expect(box.sent.map((m) => m.to).sort()).toEqual([boss.email, lead2.email].sort());
      expect(box.sent[0]?.subject).toBe("Leads this morning: 2 to review, 1 overdue");
      expect(box.sent[0]?.text).toContain(late.company);
      expect(box.sent[0]?.text).toContain(`${TAG}-tenders`);

      // Once a day.
      expect(await sendDueDigest(d.id, LATER, box.deps)).toEqual({ sent: 0, skipped: "not due" });
      expect(box.sent).toHaveLength(2);
      expect(await d.db.auditLog.count({ where: { entity: "Job", entityId: DIGEST_JOB } })).toBe(1);

      // And again the next morning.
      expect(await sendDueDigest(d.id, NEXT_DAY, box.deps)).toMatchObject({
        sent: 2,
        day: "2026-12-10",
      });
    } finally {
      await d.remove();
    }
  });

  it("sends nothing on a morning with nothing to report, and does not try again that day", async () => {
    const d = await createTestOrg(`${TAG}f`);
    try {
      await d.user("boss", "ADMIN", null);
      const box = mailbox();
      expect(await sendDueDigest(d.id, MORNING, box.deps)).toEqual({ sent: 0, day: "2026-12-09" });
      expect(box.calls).toHaveLength(0);
      expect(await sendDueDigest(d.id, LATER, box.deps)).toEqual({ sent: 0, skipped: "not due" });
    } finally {
      await d.remove();
    }
  });

  it("a digest that cannot be sent does not throw", async () => {
    const d = await createTestOrg(`${TAG}g`);
    try {
      await d.user("boss", "ADMIN", null);
      await lead(d, { status: "SUGGESTED" });
      const down = mailbox({ fail: true });
      expect(await sendDueDigest(d.id, MORNING, down.deps)).toEqual({ sent: 0, day: "2026-12-09" });
    } finally {
      await d.remove();
    }
  });

  it("is not offered to someone outside the organisation's managers", async () => {
    expect((await getAlertPreferences(outsider)).email).toBe(outsider.email);
    expect((await getAlertPreferences(rep2)).digestOffered).toBe(false);
  });
});
