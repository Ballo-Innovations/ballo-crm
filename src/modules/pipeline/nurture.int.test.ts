import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { ingestLead } from "./intake/handler";
import { nurtureLead, resumeLead, returnDueNurtureLeads, updateLead } from "./mutations";
import { listLeads } from "./queries";
import { parseLeadListParams } from "./service";

// E14-08 against a real database: parking a lead, the list views, and the two ways back.
const TAG = `nu${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2030-03-01T10:00:00Z");
let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let outsider: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let n = 0;
async function lead(over: Record<string, unknown> = {}) {
  n += 1;
  return org.db.lead.create({
    data: {
      company: `${TAG} Lumwana Stores ${n}`,
      contactName: "Mutale Bwalya",
      ownerId: rep.id,
      ...over,
    },
  });
}
const row = (id: string) => org.db.lead.findUniqueOrThrow({ where: { id } });
const ids = async (user: SessionUser, query: Record<string, string | string[]>) =>
  (await listLeads(user, parseLeadListParams({ q: TAG, ...query }))).rows.map((l) => l.id);

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  outsider = await org.user("out", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("nurtureLead", () => {
  it("parks a lead with its revisit date (09:00 Lusaka, stored in UTC) and reason, audited", async () => {
    const l = await lead({ status: "CONTACTED" });
    const saved = await nurtureLead(
      rep,
      l.id,
      { revisitDate: "2030-04-15", reason: "  Budget opens in April  " },
      NOW,
    );
    expect(saved).toMatchObject({ status: "NURTURE", nurtureReason: "Budget opens in April" });
    const stored = await row(l.id);
    expect(stored.status).toBe("NURTURE");
    expect(stored.revisitAt?.toISOString()).toBe("2030-04-15T07:00:00.000Z");
    expect(stored.ownerId).toBe(rep.id);
    const audit = await org.db.auditLog.findMany({ where: { entityId: l.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity: "Lead", action: "UPDATE", actorId: rep.id });
  });

  it("refuses a missing, past, same-day or far-off date and saves nothing", async () => {
    const l = await lead();
    for (const revisitDate of ["", "2030-03-01", "2030-02-01", "2033-01-01", "not a date"]) {
      const err = await caught(nurtureLead(rep, l.id, { revisitDate, reason: "" }, NOW));
      expect(err.code, revisitDate).toBe("VALIDATION");
      expect(err.fields?.revisitDate, revisitDate).toBeTruthy();
    }
    const long = await caught(
      nurtureLead(rep, l.id, { revisitDate: "2030-04-15", reason: "x".repeat(301) }, NOW),
    );
    expect(long.fields?.reason).toBeTruthy();
    expect((await row(l.id)).status).toBe("NEW");
    expect(await org.db.auditLog.count({ where: { entityId: l.id } })).toBe(0);
  });

  it("refuses a converted lead and one already being nurtured", async () => {
    const done = await lead({ status: "CONVERTED" });
    const parked = await lead({ status: "NURTURE", revisitAt: new Date("2030-05-01T07:00:00Z") });
    for (const l of [done, parked]) {
      const err = await caught(nurtureLead(manager, l.id, { revisitDate: "2030-04-15" }, NOW));
      expect(err.code).toBe("CONFLICT");
    }
    expect((await row(parked.id)).revisitAt?.toISOString()).toBe("2030-05-01T07:00:00.000Z");
  });

  it("is closed to read-only roles, to a rep outside the lead's team and to another organisation", async () => {
    const l = await lead();
    const input = { revisitDate: "2030-04-15" };
    expect((await caught(nurtureLead(readonly, l.id, input, NOW))).code).toBe("FORBIDDEN");
    expect((await caught(nurtureLead(outsider, l.id, input, NOW))).code).toBe("NOT_FOUND");
    const stranger = await other.user("adm", "ADMIN");
    expect((await caught(nurtureLead(stranger, l.id, input, NOW))).code).toBe("NOT_FOUND");
    expect((await row(l.id)).status).toBe("NEW");
  });
});

describe("the leads list", () => {
  it("leaves nurtured leads out by default, counts them, and lists them by soonest revisit", async () => {
    const open = await lead();
    const later = await lead();
    const sooner = await lead();
    await nurtureLead(rep, later.id, { revisitDate: "2030-06-01" }, NOW);
    await nurtureLead(
      rep,
      sooner.id,
      { revisitDate: "2030-04-01", reason: "After the audit" },
      NOW,
    );

    const base = await listLeads(rep, parseLeadListParams({ q: TAG }));
    const shown = base.rows.map((l) => l.id);
    expect(shown).toContain(open.id);
    expect(shown).not.toContain(later.id);
    expect(shown).not.toContain(sooner.id);
    expect(base.nurturing).toBeGreaterThanOrEqual(2);

    const parked = await ids(rep, { status: "NURTURE" });
    expect(parked).not.toContain(open.id);
    expect(parked.indexOf(sooner.id)).toBeGreaterThanOrEqual(0);
    expect(parked.indexOf(sooner.id)).toBeLessThan(parked.indexOf(later.id));
    const flipped = await ids(rep, { status: "NURTURE", sort: "-revisit" });
    expect(flipped.indexOf(later.id)).toBeLessThan(flipped.indexOf(sooner.id));

    const view = await listLeads(rep, parseLeadListParams({ q: TAG, status: "NURTURE" }));
    const r = view.rows.find((x) => x.id === sooner.id)!;
    expect(r.nurtureReason).toBe("After the audit");
    expect(new Date(r.revisitAt!).toISOString()).toBe("2030-04-01T07:00:00.000Z");
  });

  it("keeps a nurtured lead nurtured when its other details are edited", async () => {
    const l = await lead();
    await nurtureLead(rep, l.id, { revisitDate: "2030-04-15" }, NOW);
    await updateLead(rep, l.id, {
      company: l.company,
      contactName: "Chanda Mumba",
      status: "",
    });
    const stored = await row(l.id);
    expect(stored).toMatchObject({ status: "NURTURE", contactName: "Chanda Mumba" });
    expect(stored.revisitAt).not.toBeNull();
  });
});

describe("resumeLead", () => {
  it("brings a nurtured lead back as Contacted, keeps the reason, and is audited", async () => {
    const l = await lead();
    await nurtureLead(
      rep,
      l.id,
      { revisitDate: "2030-04-15", reason: "Board meets in April" },
      NOW,
    );
    const back = await resumeLead(rep, l.id);
    expect(back).toMatchObject({ status: "CONTACTED", revisitAt: null });
    expect((await row(l.id)).nurtureReason).toBe("Board meets in April");
    expect(await org.db.auditLog.count({ where: { entityId: l.id } })).toBe(2);
    expect(await ids(rep, {})).toContain(l.id);
  });

  it("refuses a lead that is not nurtured, and a read-only user", async () => {
    const l = await lead();
    expect((await caught(resumeLead(rep, l.id))).code).toBe("CONFLICT");
    await nurtureLead(rep, l.id, { revisitDate: "2030-04-15" }, NOW);
    expect((await caught(resumeLead(readonly, l.id))).code).toBe("FORBIDDEN");
    expect((await row(l.id)).status).toBe("NURTURE");
  });
});

describe("returnDueNurtureLeads", () => {
  it("returns a lead on its date with a task for its owner and a notification, once", async () => {
    const due = await lead();
    const notYet = await lead();
    await nurtureLead(rep, due.id, { revisitDate: "2030-03-10", reason: "Budget in March" }, NOW);
    await nurtureLead(rep, notYet.id, { revisitDate: "2030-03-20" }, NOW);

    const before = new Date("2030-03-10T06:59:00Z");
    expect(await returnDueNurtureLeads(org.id, before)).toBe(0);
    expect((await row(due.id)).status).toBe("NURTURE");

    const at = new Date("2030-03-10T07:00:00Z");
    expect(await returnDueNurtureLeads(org.id, at)).toBe(1);
    expect(await row(due.id)).toMatchObject({ status: "CONTACTED", revisitAt: null });
    expect((await row(notYet.id)).status).toBe("NURTURE");

    const tasks = await org.db.task.findMany({ where: { leadId: due.id } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      title: `Revisit ${due.company}`,
      ownerId: rep.id,
      source: "AUTOMATION",
      note: "Budget in March",
      completedAt: null,
    });
    expect(tasks[0]!.dueAt.toISOString()).toBe(at.toISOString());
    const notes = await org.db.notification.findMany({
      where: { userId: rep.id, href: `/leads?open=${due.id}` },
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toBe(`Time to revisit ${due.company}`);
    const audit = await org.db.auditLog.findMany({
      where: { entityId: due.id },
      orderBy: { createdAt: "asc" },
    });
    expect(audit).toHaveLength(2);
    expect(audit.some((a) => a.actorId === null)).toBe(true);

    // A second run finds nothing to do: no second task, no second notification.
    expect(await returnDueNurtureLeads(org.id, at)).toBe(0);
    expect(await org.db.task.count({ where: { leadId: due.id } })).toBe(1);
  });

  it("leaves another organisation's nurtured leads alone", async () => {
    const theirs = await other.db.lead.create({
      data: {
        company: `${TAG} Elsewhere`,
        contactName: "A",
        status: "NURTURE",
        revisitAt: new Date("2030-01-01T07:00:00Z"),
      },
    });
    await returnDueNurtureLeads(org.id, new Date("2031-01-01T00:00:00Z"));
    expect((await other.db.lead.findUniqueOrThrow({ where: { id: theirs.id } })).status).toBe(
      "NURTURE",
    );
  });
});

describe("a reply from someone being nurtured", () => {
  it("brings the lead back at once, notes the message and tells the owner", async () => {
    const email = `mutale@${TAG}-lumwana.co.zm`;
    const l = await lead({ email });
    await nurtureLead(rep, l.id, { revisitDate: "2030-09-01", reason: "Asked to wait" }, NOW);

    const out = await ingestLead(
      {
        channel: "EMAIL",
        channelRef: `${TAG}-reply-1`,
        from: `Mutale Bwalya <${email}>`,
        message: "We have budget now, please send the quote.",
        raw: { subject: "Re: fibre" },
      },
      { actor: null, organisationId: org.id, now: NOW },
    );
    expect(out).toMatchObject({ kind: "MERGED", leadId: l.id });
    const stored = await row(l.id);
    expect(stored).toMatchObject({ status: "CONTACTED", revisitAt: null });
    expect(stored.notes).toContain("We have budget now");
    expect(await org.db.lead.count({ where: { email } })).toBe(1);
    const notes = await org.db.notification.findMany({
      where: { userId: rep.id, href: `/leads?open=${l.id}` },
    });
    expect(notes.map((x) => x.title)).toContain(`${l.company} wrote back`);
  });
});
