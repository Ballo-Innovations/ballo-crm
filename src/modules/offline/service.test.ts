import { describe, expect, it } from "vitest";

import {
  MAX_LEAD_NOTES,
  accountRecord,
  appendNote,
  applyResults,
  eventsSoon,
  formatRecent,
  happenedAt,
  keepBoth,
  leadRecord,
  markAttended,
  noteTitle,
  notesChanged,
  offlineBriefing,
  offlineEvent,
  offlineTasks,
  opportunityRecord,
  parseRecent,
  pendingItems,
  pushRecent,
  queueCounts,
  recordHref,
  refFromLocation,
  statusForError,
  type QueueEntry,
} from "./service";
import { MAX_RECENT, syncItemSchema, syncRequestSchema, type QueuedItem } from "./types";

// E21-19: recently opened records, today's tasks and the briefing are readable offline;
// engagement logs, notes and attendance check-ins made offline queue and sync when back online,
// with conflicts shown.

const words = { account: "Account", lead: "Lead", deal: "Opportunity" };
const now = new Date("2031-03-10T09:00:00Z");

describe("recently opened records", () => {
  it("knows which record a page address opens", () => {
    expect(refFromLocation("/accounts", "a1")).toEqual({ type: "account", id: "a1" });
    expect(refFromLocation("/leads", "l1")).toEqual({ type: "lead", id: "l1" });
    expect(refFromLocation("/pipeline", "o1")).toEqual({ type: "opportunity", id: "o1" });
  });

  it("ignores other pages, a closed record and the create forms", () => {
    expect(refFromLocation("/contracts", "c1")).toBeNull();
    expect(refFromLocation("/accounts", null)).toBeNull();
    expect(refFromLocation("/accounts", "new")).toBeNull();
    expect(refFromLocation("/accounts", "new-person")).toBeNull();
  });

  it("keeps the latest first, each record once, and drops the oldest", () => {
    let list = pushRecent([], { type: "lead", id: "l1" });
    list = pushRecent(list, { type: "account", id: "a1" });
    list = pushRecent(list, { type: "lead", id: "l1" });
    expect(formatRecent(list)).toBe("lead:l1,account:a1");
    for (let i = 0; i < MAX_RECENT + 3; i += 1)
      list = pushRecent(list, { type: "lead", id: `x${i}` });
    expect(list).toHaveLength(MAX_RECENT);
    expect(list[0]).toEqual({ type: "lead", id: `x${MAX_RECENT + 2}` });
  });

  it("reads the list back, leaving out what it does not know", () => {
    expect(parseRecent("lead:l1, account:a1,lead:l1,contract:c1,:x,lead:,nonsense")).toEqual([
      { type: "lead", id: "l1" },
      { type: "account", id: "a1" },
    ]);
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("")).toEqual([]);
    expect(parseRecent(`lead:${"x".repeat(65)}`)).toEqual([]);
    const many = Array.from({ length: MAX_RECENT + 5 }, (_, i) => `lead:l${i}`).join(",");
    expect(parseRecent(many)).toHaveLength(MAX_RECENT);
  });

  it("links a record back to its own page", () => {
    expect(recordHref({ type: "opportunity", id: "o 1" })).toBe("/pipeline?open=o%201");
  });
});

describe("how a record reads offline", () => {
  it("an account carries its people, so an engagement can name who it was with", () => {
    const r = accountRecord(
      {
        id: "a1",
        name: "Chongwe Farms",
        city: "Lusaka",
        sectorName: "Agriculture",
        owner: "Ruth Phiri",
        openDeals: 2,
        pipelineLabel: "K1.2M",
      },
      [{ id: "c1", firstName: "Mutale", lastName: "Banda", phone: "+260977000111" }],
      words,
    );
    expect(r.title).toBe("Chongwe Farms");
    expect(r.subtitle).toBe("Account · Lusaka");
    expect(r.facts).toContainEqual({ label: "Open", value: "2 (K1.2M)" });
    expect(r.people).toEqual([{ id: "c1", name: "Mutale Banda", phone: "+260977000111" }]);
    expect(r.accountId).toBe("a1");
    expect(r.href).toBe("/accounts?open=a1");
  });

  it("leaves out what is empty", () => {
    const r = accountRecord(
      {
        id: "a1",
        name: "X",
        city: null,
        sectorName: "",
        owner: "R",
        openDeals: 0,
        pipelineLabel: "K0",
      },
      [],
      words,
    );
    expect(r.subtitle).toBe("Account");
    expect(r.facts).toEqual([{ label: "Owner", value: "R" }]);
  });

  it("a lead carries its notes: what an offline note is added to", () => {
    const base = {
      id: "l1",
      company: "Kafue Retail",
      contactName: "Thandiwe Zulu",
      email: null,
      phone: "+260955000222",
      source: "Referral",
      owner: null,
      notes: "Asked for a quote.",
    };
    const r = leadRecord(base, "Contacted", words);
    expect(r.title).toBe("Kafue Retail");
    expect(r.subtitle).toBe("Lead · Contacted");
    expect(r.facts.map((f) => f.label)).toEqual(["Contact", "Phone", "Source"]);
    expect(r.notes).toBe("Asked for a quote.");
    expect(r.accountId).toBeNull();
    const person = leadRecord({ ...base, company: "" }, "New", words);
    expect(person.title).toBe("Thandiwe Zulu");
    expect(person.facts.map((f) => f.label)).not.toContain("Contact");
  });

  it("a deal logs engagement on its account", () => {
    const r = opportunityRecord(
      {
        id: "o1",
        name: "Fibre upgrade",
        account: { id: "a1", name: "Chongwe Farms" },
        owner: "Ruth Phiri",
        contacts: [{ id: "c1", name: "Mutale Banda" }],
      },
      { stage: "Negotiate", value: "K250,000", closes: "30 Jun 2031" },
      words,
    );
    expect(r.subtitle).toBe("Opportunity · Chongwe Farms");
    expect(r.accountId).toBe("a1");
    expect(r.people).toEqual([{ id: "c1", name: "Mutale Banda", phone: null }]);
    expect(r.facts[0]).toEqual({ label: "Stage", value: "Negotiate" });
  });
});

describe("today, offline", () => {
  const task = (id: string) => ({
    id,
    title: `Call ${id}`,
    dueAt: "2031-03-10T08:00:00Z",
    subject: { label: "Kafue Retail" },
  });

  it("keeps today's tasks and the overdue ones, overdue first", () => {
    const tasks = offlineTasks({ overdue: [task("late")], today: [task("now")] }, () => "10 Mar");
    expect(tasks.map((t) => [t.id, t.overdue])).toEqual([
      ["late", true],
      ["now", false],
    ]);
    expect(tasks[0]).toMatchObject({ due: "10 Mar", about: "Kafue Retail" });
  });

  it("keeps the briefing's lines", () => {
    expect(
      offlineBriefing([
        { key: "lead:l1", name: "Thandiwe", detail: "Kafue", reason: "New", ...{ id: "l1" } },
      ]),
    ).toEqual([{ key: "lead:l1", name: "Thandiwe", detail: "Kafue", reason: "New" }]);
  });

  it("keeps the lists of events today and tomorrow, soonest first, three at most", () => {
    const at = (h: number) => ({ id: `e${h}`, startsAt: new Date(now.getTime() + h * 3_600_000) });
    expect(eventsSoon([at(40), at(30), at(-2), at(5)], now).map((e) => e.id)).toEqual([
      "e-2",
      "e5",
      "e30",
    ]);
    expect(eventsSoon([at(1), at(2), at(3), at(4)], now)).toHaveLength(3);
  });

  it("an event's offline list is its known contacts", () => {
    const e = offlineEvent(
      {
        id: "e1",
        title: "Open day",
        place: null,
        attendees: [
          { contactId: "c1", name: "Mutale Banda", status: "REGISTERED" },
          { contactId: "c2", name: "Ruth Phiri", status: "ATTENDED" },
          { contactId: null, name: "Walk-in", status: "ATTENDED" },
        ],
      },
      "Mon 10 Mar, 14:00",
    );
    expect(e.attendees).toEqual([
      { contactId: "c1", name: "Mutale Banda", attended: false },
      { contactId: "c2", name: "Ruth Phiri", attended: true },
    ]);
    expect(markAttended([e], "e1", "c1")[0]!.attendees[0]!.attended).toBe(true);
    expect(markAttended([e], "other", "c1")[0]).toBe(e);
  });
});

describe("sending what was done offline", () => {
  it("a check-in happened when it was tapped, unless the device's clock is off", () => {
    const tapped = new Date(now.getTime() - 3 * 3_600_000);
    expect(happenedAt(tapped, now)).toBe(tapped);
    expect(happenedAt(new Date(now.getTime() + 3_600_000), now)).toBe(now);
    expect(happenedAt(new Date(now.getTime() - 8 * 86_400_000), now)).toBe(now);
    expect(happenedAt(new Date("nonsense"), now)).toBe(now);
  });

  it("a note's title is its first line, cut at a word", () => {
    expect(noteTitle("  Met the buyer.\nThey want fibre. ")).toBe("Met the buyer.");
    const long = noteTitle("They asked for a revised quote covering the two extra sites in Kabwe");
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
    expect(long).toBe("They asked for a revised quote covering the two extra…");
    expect(noteTitle("x".repeat(80))).toBe(`${"x".repeat(59)}…`);
  });

  it("a lead's notes changed when they are not what the note was written against", () => {
    expect(notesChanged("Asked for a quote.", "Asked for a quote. ")).toBe(false);
    expect(notesChanged(null, "")).toBe(false);
    expect(notesChanged(null, "Called back.")).toBe(true);
    expect(notesChanged("Asked for a quote.", "Asked for two quotes.")).toBe(true);
  });

  it("adds a note under the notes, stamped, or refuses when it does not fit", () => {
    expect(appendNote(null, " Wants fibre ", "10 Mar 2031, Ruth")).toBe(
      "10 Mar 2031, Ruth: Wants fibre",
    );
    expect(appendNote("Asked for a quote.", "Wants fibre", "10 Mar 2031, Ruth")).toBe(
      "Asked for a quote.\n\n10 Mar 2031, Ruth: Wants fibre",
    );
    expect(appendNote("x".repeat(MAX_LEAD_NOTES - 5), "Wants fibre", "s")).toBeNull();
  });

  it("a record that went away or changed is a conflict; a refusal is final; the rest waits", () => {
    expect(statusForError("NOT_FOUND")).toBe("CONFLICT");
    expect(statusForError("CONFLICT")).toBe("CONFLICT");
    expect(statusForError("VALIDATION")).toBe("REJECTED");
    expect(statusForError("FORBIDDEN")).toBe("REJECTED");
    expect(statusForError("UNAUTHENTICATED")).toBe("RETRY");
    expect(statusForError("INTERNAL")).toBe("RETRY");
  });
});

describe("the queue on the device", () => {
  const note = (clientId: string): QueuedItem => ({
    kind: "NOTE",
    clientId,
    queuedAt: "2031-03-10T08:00:00.000Z",
    payload: { subject: { type: "lead", id: "l1" }, text: "Wants fibre", base: "Old" },
  });
  const entry = (clientId: string): QueueEntry => ({
    item: note(clientId),
    label: "Note on Kafue Retail",
    state: "PENDING",
    message: null,
  });

  it("what was written leaves the queue; a conflict or refusal stays with the reason", () => {
    const queue = [
      entry("c-synced-1"),
      entry("c-conflict-1"),
      entry("c-refused-1"),
      entry("c-quiet-1"),
    ];
    const after = applyResults(queue, [
      { clientId: "c-synced-1", status: "SYNCED", message: null },
      {
        clientId: "c-conflict-1",
        status: "CONFLICT",
        message: "Changed meanwhile.",
        current: "New",
      },
      { clientId: "c-refused-1", status: "REJECTED", message: "Not allowed." },
    ]);
    expect(after.map((e) => [e.item.clientId, e.state, e.message])).toEqual([
      ["c-conflict-1", "CONFLICT", "Changed meanwhile."],
      ["c-refused-1", "REJECTED", "Not allowed."],
      ["c-quiet-1", "PENDING", null],
    ]);
    expect(after[0]!.current).toBe("New");
    expect(after[1]!.current).toBeNull();
    expect(queueCounts(after)).toEqual({ waiting: 1, attention: 2 });
    expect(pendingItems(after).map((i) => i.clientId)).toEqual(["c-quiet-1"]);
  });

  it("keeping both sends the note again, against the notes as they are now", () => {
    const [conflict] = applyResults(
      [entry("c-conflict-1")],
      [{ clientId: "c-conflict-1", status: "CONFLICT", message: "Changed.", current: "New" }],
    );
    const again = keepBoth(conflict!, "c-again-0001");
    expect(again.state).toBe("PENDING");
    expect(again.item).toMatchObject({
      clientId: "c-again-0001",
      payload: { base: "New", keepBoth: true, text: "Wants fibre" },
    });
    const checkIn: QueueEntry = {
      ...entry("c-checkin-1"),
      item: {
        kind: "CHECK_IN",
        clientId: "c-checkin-1",
        queuedAt: "2031-03-10T08:00:00.000Z",
        payload: { eventId: "e1", contactId: "c1" },
      },
    };
    expect(keepBoth(checkIn, "c-again-0002")).toBe(checkIn);
  });
});

describe("what the server accepts", () => {
  const common = { clientId: "c-000000001", queuedAt: "2031-03-10T08:00:00.000Z" };

  it("an engagement, a note and a check-in", () => {
    const engagement = syncItemSchema.parse({
      ...common,
      kind: "ENGAGEMENT",
      payload: { accountId: "a1", type: "MEETING", title: " Site visit ", date: "2031-03-10" },
    });
    expect(engagement.payload).toMatchObject({ title: "Site visit", contactId: null, body: "" });
    const note = syncItemSchema.parse({
      ...common,
      kind: "NOTE",
      payload: { subject: { type: "lead", id: "l1" }, text: "Wants fibre" },
    });
    expect(note.payload).toMatchObject({ base: null, keepBoth: false });
    expect(
      syncItemSchema.safeParse({
        ...common,
        kind: "CHECK_IN",
        payload: { eventId: "e1", contactId: "c1" },
      }).success,
    ).toBe(true);
  });

  it("nothing else", () => {
    const bad = [
      { ...common, kind: "DELETE", payload: {} },
      { ...common, kind: "NOTE", payload: { subject: { type: "contract", id: "c" }, text: "x" } },
      { ...common, kind: "NOTE", payload: { subject: { type: "lead", id: "l1" }, text: " " } },
      {
        ...common,
        kind: "ENGAGEMENT",
        payload: { accountId: "a1", type: "CALL", title: "x", date: "2031-03-10" },
      },
      {
        ...common,
        kind: "ENGAGEMENT",
        payload: { accountId: "a1", type: "DEMO", title: "x", date: "10/03/2031" },
      },
      {
        ...common,
        clientId: "short",
        kind: "CHECK_IN",
        payload: { eventId: "e1", contactId: "c1" },
      },
      {
        ...common,
        queuedAt: "yesterday",
        kind: "CHECK_IN",
        payload: { eventId: "e1", contactId: "c1" },
      },
    ];
    for (const item of bad)
      expect(syncItemSchema.safeParse(item).success, JSON.stringify(item)).toBe(false);
  });

  it("a request names who queued it and carries 1 to 50 items", () => {
    const identity = { userId: "u1", organisationId: "o1" };
    expect(syncRequestSchema.safeParse({ identity, items: [{}] }).success).toBe(true);
    expect(syncRequestSchema.safeParse({ identity, items: [] }).success).toBe(false);
    expect(syncRequestSchema.safeParse({ items: [{}] }).success).toBe(false);
    expect(
      syncRequestSchema.safeParse({ identity, items: Array.from({ length: 51 }, () => ({})) })
        .success,
    ).toBe(false);
  });
});
