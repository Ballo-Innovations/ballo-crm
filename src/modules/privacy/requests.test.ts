import { describe, expect, it } from "vitest";

import { daysLeft, dueLabel, requestDueAt, requestState, sortRequests } from "./requests";

// E21-22: data protection requests are answered within 30 days of the day they arrive.
const at = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("requestDueAt", () => {
  it("is 30 days after the request was received", () => {
    expect(requestDueAt(at("2026-03-01"))).toEqual(at("2026-03-31"));
  });
});

describe("daysLeft and dueLabel", () => {
  const due = at("2026-03-31");
  it("counts whole days to the end of the due date", () => {
    expect(daysLeft(due, new Date("2026-03-19T10:00:00.000Z"))).toBe(12);
    expect(daysLeft(due, new Date("2026-03-31T23:00:00.000Z"))).toBe(0);
    expect(daysLeft(due, new Date("2026-04-01T08:00:00.000Z"))).toBe(-1);
  });

  it("says it in words", () => {
    expect(dueLabel(due, at("2026-03-19"))).toBe("Due in 12 days");
    expect(dueLabel(due, at("2026-03-30"))).toBe("Due in 1 day");
    expect(dueLabel(due, new Date("2026-03-31T09:00:00.000Z"))).toBe("Due today");
    expect(dueLabel(due, new Date("2026-04-01T09:00:00.000Z"))).toBe("1 day overdue");
    expect(dueLabel(due, new Date("2026-04-03T09:00:00.000Z"))).toBe("3 days overdue");
  });
});

describe("requestState", () => {
  const open = { status: "OPEN" as const, dueAt: at("2026-03-31") };
  it("flags a request in its last week, and one past its date", () => {
    expect(requestState(open, at("2026-03-10"))).toBe("open");
    expect(requestState(open, at("2026-03-24"))).toBe("dueSoon");
    expect(requestState(open, new Date("2026-03-31T12:00:00.000Z"))).toBe("dueSoon");
    expect(requestState(open, new Date("2026-04-01T00:00:01.000Z"))).toBe("overdue");
  });

  it("is settled once done or refused, whatever the date", () => {
    expect(requestState({ ...open, status: "DONE" }, at("2026-05-01"))).toBe("done");
    expect(requestState({ ...open, status: "REFUSED" }, at("2026-05-01"))).toBe("refused");
  });
});

describe("sortRequests", () => {
  it("puts open requests first by due date, then closed ones newest first", () => {
    const rows = [
      {
        id: "done-old",
        status: "DONE" as const,
        dueAt: at("2026-01-10"),
        completedAt: at("2026-01-05"),
      },
      { id: "open-late", status: "OPEN" as const, dueAt: at("2026-04-20"), completedAt: null },
      {
        id: "refused-new",
        status: "REFUSED" as const,
        dueAt: at("2026-02-10"),
        completedAt: at("2026-02-01"),
      },
      { id: "open-soon", status: "OPEN" as const, dueAt: at("2026-03-12"), completedAt: null },
    ];
    expect(sortRequests(rows).map((r) => r.id)).toEqual([
      "open-soon",
      "open-late",
      "refused-new",
      "done-old",
    ]);
  });
});
