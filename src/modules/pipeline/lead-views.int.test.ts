import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { toISODate } from "@/lib/dates";
import { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { assignLead, bulkLeads, moveLead, undoLeadChanges, updateLead } from "./mutations";
import { getLeadListSummary, listLeadBoard, listLeads } from "./queries";
import { LEAD_QUICK_CHANGE, parseLeadListParams } from "./service";

// Leads page review (16 Dec 2026) against a real database: the respond-first list, its counts
// and reply strip, the status board, and the quick changes (move, assign, bulk, undo).
const TAG = `lv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NOW = new Date("2030-03-01T10:00:00Z");
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

let org: TestOrg;
let other: TestOrg;
let rep: SessionUser;
let mate: SessionUser;
let outsider: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;

let n = 0;
async function lead(over: Record<string, unknown> = {}, word = "Lumwana") {
  n += 1;
  return org.db.lead.create({
    data: {
      company: `${TAG} ${word} Stores ${n}`,
      contactName: "Mutale Bwalya",
      phone: "+260971234567",
      ...over,
    },
  });
}
const row = (id: string) => org.db.lead.findUniqueOrThrow({ where: { id } });
const ids = async (user: SessionUser, query: Record<string, string> = {}, word = "") =>
  (await listLeads(user, parseLeadListParams({ q: `${TAG} ${word}`.trim(), ...query }))).rows.map(
    (l) => l.id,
  );
const audits = (id: string) =>
  org.db.auditLog.findMany({ where: { entity: "Lead", entityId: id }, orderBy: { at: "asc" } });

async function caught(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected an AppError");
}

/** A date the nurture form accepts: a month from the real today. */
const inAMonth = () => toISODate(new Date(Date.now() + 30 * 24 * HOUR));

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  mate = await org.user("mate", "REP", `${TAG}-a`);
  outsider = await org.user("out", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("the respond-first list", () => {
  it("puts leads owed a first reply first by reply-by time, then the open rest and the closed, newest first", async () => {
    const w = "Respond";
    const late = await lead({ createdAt: ago(30 * HOUR) }, w); // due 6h ago (no time of its own)
    const timed = await lead({ createdAt: ago(2 * HOUR), slaDueAt: ago(HOUR) }, w); // due 1h ago
    const soon = await lead({ createdAt: ago(HOUR) }, w); // due in 23h
    const touched = await lead({ createdAt: ago(0.2 * HOUR), firstTouchAt: ago(0.1 * HOUR) }, w);
    const contacted = await lead({ status: "CONTACTED", createdAt: ago(0.1 * HOUR) }, w);
    const old = await lead({ status: "QUALIFIED", createdAt: ago(72 * HOUR) }, w);
    const won = await lead({ status: "CONVERTED", createdAt: ago(0.05 * HOUR) }, w);
    const out = await lead({ status: "DISQUALIFIED", createdAt: ago(48 * HOUR) }, w);
    await lead({ status: "NURTURE", createdAt: ago(0.01 * HOUR) }, w);
    await lead({ status: "SUGGESTED", createdAt: ago(0.01 * HOUR) }, w);

    const order = [late, timed, soon, contacted, touched, old, won, out].map((l) => l.id);
    expect(await ids(manager, { sort: "reply" }, w)).toEqual(order);
    // Paged, the groups carry on from one page to the next.
    expect(await ids(manager, { sort: "reply", pageSize: "3", page: "2" }, w)).toEqual(order.slice(3, 6));
    expect(await ids(manager, { sort: "reply", pageSize: "3", page: "3" }, w)).toEqual(order.slice(6));
    // In a tab the same rule holds: New is the owed ones first, then the touched one.
    expect(await ids(manager, { sort: "reply", status: "NEW" }, w)).toEqual(
      [late, timed, soon, touched].map((l) => l.id),
    );
    // Without a sort (the API, the export) it stays newest first.
    expect((await ids(manager, {}, w))[0]).toBe(won.id);
  });

  it("sorts by best fit, unscored last, and carries the fit and the reply clock on each row", async () => {
    const w = "Fit";
    const low = await lead({ fitScore: 31, grade: "BRONZE" }, w);
    const none = await lead({}, w);
    const high = await lead({ fitScore: 86, grade: "PLATINUM", slaDueAt: ago(-HOUR) }, w);
    expect(await ids(manager, { sort: "fit" }, w)).toEqual([high.id, low.id, none.id]);
    const r = await listLeads(manager, parseLeadListParams({ q: `${TAG} ${w}`, sort: "fit" }));
    expect(r.rows[0]).toMatchObject({
      fitScore: 86,
      grade: "PLATINUM",
      slaDueAt: ago(-HOUR),
      firstTouchAt: null,
      rejectedReason: null,
    });
  });

  it("filters by owner: the user's own leads, or the unassigned pool", async () => {
    const w = "Owner";
    const mine = await lead({ ownerId: rep.id }, w);
    const pool = await lead({}, w);
    const theirs = await lead({ ownerId: mate.id }, w);
    expect(new Set(await ids(rep, {}, w))).toEqual(new Set([mine.id, pool.id, theirs.id]));
    expect(await ids(rep, { owner: "me" }, w)).toEqual([mine.id]);
    expect(await ids(rep, { owner: "none" }, w)).toEqual([pool.id]);
    expect(await ids(manager, { owner: "me" }, w)).toEqual([]);
  });
});

describe("the counts around the list", () => {
  it("counts each tab under the other filters, and the unassigned leads in the tab", async () => {
    const w = "Counts";
    await lead({ ownerId: rep.id }, w);
    await lead({}, w);
    await lead({ status: "CONTACTED", ownerId: rep.id }, w);
    await lead({ status: "NURTURE" }, w);
    await lead({ status: "DISQUALIFIED" }, w);
    await lead({ status: "SUGGESTED" }, w);
    const summary = (query: Record<string, string>) =>
      getLeadListSummary(manager, parseLeadListParams({ q: `${TAG} ${w}`, ...query }), NOW);

    const all = await summary({});
    expect(all.tabs).toEqual({ ALL: 4, NEW: 2, CONTACTED: 1, QUALIFIED: 0, NURTURE: 1, CLOSED: 1 });
    expect(all.unassigned).toBe(2); // the new one and the disqualified one; nurture is not in All
    expect((await summary({ status: "NEW" })).unassigned).toBe(1);
    expect((await summary({ status: "NURTURE" })).unassigned).toBe(1);
    // The owner filter narrows the tabs, but not the count of unassigned leads beside it.
    const mine = await getLeadListSummary(rep, parseLeadListParams({ q: `${TAG} ${w}`, owner: "me" }), NOW);
    expect(mine.tabs).toMatchObject({ ALL: 2, NEW: 1, CONTACTED: 1, CLOSED: 0 });
    expect(mine.unassigned).toBe(2);
  });

  it("tells who is waiting for a first reply, how many are late, which to open, and the month's median", async () => {
    const strip = await createTestOrg(`${TAG}s`);
    try {
      const admin = await strip.user("adm", "ADMIN");
      const make = (data: Record<string, unknown>) =>
        strip.db.lead.create({ data: { company: `${TAG} Strip`, contactName: "Ruth Phiri", ...data } });
      const worst = await make({ createdAt: ago(30 * HOUR) }); // due 6h ago
      await make({ createdAt: ago(3 * HOUR), slaDueAt: ago(HOUR) }); // due 1h ago
      await make({ createdAt: ago(HOUR) }); // due in 23h
      // Replied this month (Lusaka): in 42 minutes and in 300 minutes; one from last month.
      await make({ status: "CONTACTED", createdAt: ago(3 * HOUR), firstTouchAt: ago(3 * HOUR - 42 * 60_000) });
      await make({ status: "QUALIFIED", createdAt: ago(10 * HOUR), firstTouchAt: ago(5 * HOUR) });
      await make({ status: "QUALIFIED", createdAt: ago(40 * 24 * HOUR), firstTouchAt: ago(39 * 24 * HOUR) });

      const { reply } = await getLeadListSummary(admin, parseLeadListParams({ q: "nothing matches" }), NOW);
      expect(reply).toEqual({ waiting: 3, late: 2, nextId: worst.id, medianMinutes: 171 });

      const quiet = await getLeadListSummary(
        admin,
        parseLeadListParams({}),
        new Date("2030-05-01T10:00:00Z"),
      );
      expect(quiet.reply.medianMinutes).toBeNull();
    } finally {
      await strip.remove();
    }
  });
});

describe("the status board", () => {
  it("shows New, Contacted, Qualified and Nurture with their counts, and closed leads apart", async () => {
    const w = "Board";
    const late = await lead({ createdAt: ago(30 * HOUR) }, w);
    const soon = await lead({ createdAt: ago(HOUR) }, w);
    const touched = await lead({ createdAt: ago(0.5 * HOUR), firstTouchAt: ago(0.2 * HOUR) }, w);
    const busy = await lead({ status: "CONTACTED", ownerId: rep.id }, w);
    const idle = await lead({ status: "CONTACTED" }, w);
    await org.db.task.create({
      data: { title: "Call back", dueAt: NOW, ownerId: rep.id, leadId: busy.id },
    });
    const fit = await lead({ status: "QUALIFIED", fitScore: 70, grade: "GOLD" }, w);
    const unfit = await lead({ status: "QUALIFIED" }, w);
    const later = await lead({ status: "NURTURE", revisitAt: new Date("2030-06-01T07:00:00Z") }, w);
    const sooner = await lead({ status: "NURTURE", revisitAt: new Date("2030-04-01T07:00:00Z") }, w);
    const won = await lead({ status: "CONVERTED" }, w);
    await lead({ status: "REJECTED" }, w);
    await lead({ status: "SUGGESTED" }, w);

    const board = await listLeadBoard(
      manager,
      parseLeadListParams({ q: `${TAG} ${w}` }),
      { reviews: true },
      NOW,
    );
    const col = (s: string) => board.columns.find((c) => c.status === s)!;
    expect(board.columns.map((c) => c.status)).toEqual(["NEW", "CONTACTED", "QUALIFIED", "NURTURE"]);
    expect(col("NEW")).toMatchObject({ total: 3, overdue: 1 });
    expect(col("NEW").rows.map((r) => r.id)).toEqual([late.id, soon.id, touched.id]);
    expect(col("CONTACTED")).toMatchObject({ total: 2, noNextStep: 1 });
    expect(new Set(col("CONTACTED").rows.map((r) => r.id))).toEqual(new Set([busy.id, idle.id]));
    expect(col("QUALIFIED").rows.map((r) => r.id)).toEqual([fit.id, unfit.id]);
    expect(col("NURTURE").rows.map((r) => r.id)).toEqual([sooner.id, later.id]);
    expect(board.closed.total).toBe(1);
    expect(board.closed.rows.map((r) => r.id)).toEqual([won.id]);
    expect(board.rejected).toBeGreaterThanOrEqual(1);

    // Owner filter applies to the columns; someone who does not review sees no rejected count.
    const mine = await listLeadBoard(rep, parseLeadListParams({ q: `${TAG} ${w}`, owner: "me" }), {}, NOW);
    expect(mine.columns.map((c) => c.total)).toEqual([0, 1, 0, 0]);
    expect(mine.rejected).toBe(0);
  });
});

describe("moving a lead", () => {
  it("marks a new lead contacted: its first reply is stamped, a rep picks up a pool lead, audited as a quick change", async () => {
    const l = await lead();
    const saved = await moveLead(rep, l.id, { status: "CONTACTED" }, NOW);
    expect(saved).toMatchObject({ status: "CONTACTED", ownerId: rep.id, firstTouchAt: NOW });
    const log = await audits(l.id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: "UPDATE", actorId: rep.id });
    expect(log[0]!.after).toMatchObject({ status: "CONTACTED", ownerId: rep.id, via: LEAD_QUICK_CHANGE });
    expect(log[0]!.before).toMatchObject({ status: "NEW", ownerId: null, firstTouchAt: null });
    // Already there: nothing changes and nothing is logged.
    await moveLead(rep, l.id, { status: "CONTACTED" }, NOW);
    expect(await audits(l.id)).toHaveLength(1);
  });

  it("parks a lead with a revisit date, and disqualifies one with a reason that reopening clears", async () => {
    const l = await lead({ ownerId: rep.id, status: "CONTACTED", firstTouchAt: ago(HOUR) });
    const missing = await caught(moveLead(rep, l.id, { status: "NURTURE", revisitDate: "" }));
    expect(missing.fields?.revisitDate).toBeTruthy();
    await moveLead(rep, l.id, { status: "NURTURE", revisitDate: inAMonth(), reason: "Budget in April" });
    expect(await row(l.id)).toMatchObject({ status: "NURTURE", nurtureReason: "Budget in April" });
    expect((await row(l.id)).revisitAt).not.toBeNull();

    const noReason = await caught(moveLead(rep, l.id, { status: "DISQUALIFIED", reason: " " }));
    expect(noReason.fields?.reason).toBeTruthy();
    await moveLead(rep, l.id, { status: "DISQUALIFIED", reason: "Chose someone else" });
    expect(await row(l.id)).toMatchObject({
      status: "DISQUALIFIED",
      rejectedReason: "Chose someone else",
      revisitAt: null,
      nurtureReason: "Budget in April",
    });
    await moveLead(rep, l.id, { status: "CONTACTED" });
    expect(await row(l.id)).toMatchObject({ status: "CONTACTED", rejectedReason: null });
  });

  it("leaves converted leads and suggestions alone, and is closed to those who may not change the lead", async () => {
    const won = await lead({ status: "CONVERTED", ownerId: rep.id });
    const suggestion = await lead({ status: "SUGGESTED" });
    expect((await caught(moveLead(manager, won.id, { status: "NEW" }))).code).toBe("CONFLICT");
    expect((await caught(moveLead(manager, suggestion.id, { status: "NEW" }))).code).toBe("CONFLICT");

    const theirs = await lead({ ownerId: mate.id });
    expect((await caught(moveLead(rep, theirs.id, { status: "CONTACTED" }))).code).toBe("FORBIDDEN");
    expect((await caught(moveLead(outsider, theirs.id, { status: "CONTACTED" }))).code).toBe("NOT_FOUND");
    expect((await caught(moveLead(readonly, theirs.id, { status: "CONTACTED" }))).code).toBe("FORBIDDEN");
    const stranger = await other.user("adm", "ADMIN");
    expect((await caught(moveLead(stranger, theirs.id, { status: "CONTACTED" }))).code).toBe("NOT_FOUND");
    expect((await row(theirs.id)).status).toBe("NEW");
    expect(await audits(theirs.id)).toHaveLength(0);
  });
});

describe("assigning a lead", () => {
  it("lets a manager give a lead to someone or send it back to the pool", async () => {
    const l = await lead();
    await assignLead(manager, l.id, { ownerId: rep.id });
    expect((await row(l.id)).ownerId).toBe(rep.id);
    await assignLead(manager, l.id, { ownerId: "" });
    expect((await row(l.id)).ownerId).toBeNull();
    const log = await audits(l.id);
    expect(log.map((a) => (a.after as { ownerId: string | null }).ownerId)).toEqual([rep.id, null]);
    const gone = await caught(assignLead(manager, l.id, { ownerId: other.id }));
    expect(gone.code).toBe("VALIDATION");
  });

  it("lets a rep pick up a pool lead for themselves, and nothing more", async () => {
    const pool = await lead();
    await assignLead(rep, pool.id, { ownerId: rep.id });
    expect((await row(pool.id)).ownerId).toBe(rep.id);
    expect((await caught(assignLead(rep, pool.id, { ownerId: mate.id }))).code).toBe("FORBIDDEN");
    expect((await caught(assignLead(rep, pool.id, { ownerId: "" }))).code).toBe("FORBIDDEN");
    const theirs = await lead({ ownerId: mate.id });
    expect((await caught(assignLead(rep, theirs.id, { ownerId: rep.id }))).code).toBe("FORBIDDEN");
    expect((await row(theirs.id)).ownerId).toBe(mate.id);
  });
});

describe("the bulk bar", () => {
  it("marks the new ones contacted, leaves the rest, and skips leads the user may not change", async () => {
    const fresh = await lead();
    const mine = await lead({ ownerId: rep.id });
    const already = await lead({ status: "QUALIFIED", ownerId: rep.id });
    const theirs = await lead({ ownerId: mate.id });
    const res = await bulkLeads(rep, {
      ids: [fresh.id, mine.id, already.id, theirs.id, fresh.id],
      action: "contacted",
    }, NOW);
    expect(res).toEqual({ changed: [fresh.id, mine.id], unchanged: 1, skipped: 1 });
    expect(await row(fresh.id)).toMatchObject({ status: "CONTACTED", ownerId: rep.id, firstTouchAt: NOW });
    expect((await row(theirs.id)).status).toBe("NEW");
  });

  it("assigns the ticked leads to the user", async () => {
    const a = await lead();
    const b = await lead({ ownerId: mate.id });
    const res = await bulkLeads(manager, { ids: [a.id, b.id], action: "assign_me" });
    expect(res).toEqual({ changed: [a.id, b.id], unchanged: 0, skipped: 0 });
    expect((await row(b.id)).ownerId).toBe(manager.id);
    expect((await caught(bulkLeads(manager, { ids: [], action: "assign_me" }))).code).toBe("VALIDATION");
    expect((await caught(bulkLeads(readonly, { ids: [a.id], action: "assign_me" }))).code).toBe("FORBIDDEN");
  });
});

describe("undo", () => {
  it("puts a quick change back as it was, audited", async () => {
    const l = await lead();
    await moveLead(rep, l.id, { status: "QUALIFIED" });
    expect(await undoLeadChanges(rep, { ids: [l.id] })).toEqual({ undone: [l.id] });
    expect(await row(l.id)).toMatchObject({ status: "NEW", ownerId: null, firstTouchAt: null });
    const log = await audits(l.id);
    expect(log).toHaveLength(2);
    expect(log[1]!.after).toMatchObject({ status: "NEW", via: "undo" });
    // An undo is not undone again.
    expect(await undoLeadChanges(rep, { ids: [l.id] })).toEqual({ undone: [] });
  });

  it("puts back a bulk change, lead by lead", async () => {
    const a = await lead();
    const b = await lead();
    const { changed } = await bulkLeads(manager, { ids: [a.id, b.id], action: "assign_me" });
    expect((await undoLeadChanges(manager, { ids: changed })).undone).toEqual([a.id, b.id]);
    expect((await row(a.id)).ownerId).toBeNull();
    expect((await row(b.id)).ownerId).toBeNull();
  });

  it("leaves a lead changed since, a form edit, someone else's change and an old change", async () => {
    const changedSince = await lead({ ownerId: rep.id });
    await moveLead(rep, changedSince.id, { status: "CONTACTED" });
    await moveLead(manager, changedSince.id, { status: "QUALIFIED" });
    expect((await undoLeadChanges(rep, { ids: [changedSince.id] })).undone).toEqual([]);

    const edited = await lead({ ownerId: rep.id });
    await updateLead(rep, edited.id, {
      company: `${TAG} Edited`,
      contactName: "Mutale Bwalya",
      status: "QUALIFIED",
    });
    expect((await undoLeadChanges(rep, { ids: [edited.id] })).undone).toEqual([]);
    expect((await row(edited.id)).status).toBe("QUALIFIED");

    const old = await lead({ ownerId: rep.id });
    await moveLead(rep, old.id, { status: "CONTACTED" });
    const later = new Date(Date.now() + 11 * 60_000);
    expect((await undoLeadChanges(rep, { ids: [old.id] }, later)).undone).toEqual([]);
    expect((await undoLeadChanges(mate, { ids: [old.id] })).undone).toEqual([]);
    expect((await row(old.id)).status).toBe("CONTACTED");
  });
});
