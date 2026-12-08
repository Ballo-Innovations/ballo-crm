import { describe, expect, it } from "vitest";

import type { IntakeOutcome } from "@/modules/pipeline/intake/types";

import {
  runCapped,
  runError,
  runStatus,
  skipMessage,
  sourceDue,
  sourceInterval,
  sourceSkipReason,
  sourcesToRun,
  sourceTemplate,
  tallyOutcomes,
} from "./service";
import { defineSource, emptyConfigSchema, notBuilt } from "./sources/define";
import { sourceDefinition } from "./sources/registry";
import type { AnySourceDefinition } from "./sources/types";

// E13-04: when a source may run, when it is due, the run counts and the concurrency caps.

const AT = new Date("2026-12-03T08:00:00.000Z");
const minutesAgo = (m: number) => new Date(AT.getTime() - m * 60_000);

const poll = (over: Partial<AnySourceDefinition> = {}): AnySourceDefinition =>
  defineSource({
    key: "test-poll",
    label: "Test",
    channel: "WEB",
    mode: "poll",
    ticket: "E13-04",
    reviewFirst: true,
    plan: "GROWTH",
    defaultIntervalMinutes: 60,
    built: true,
    configSchema: emptyConfigSchema,
    defaultConfig: {},
    fixtures: {},
    ...over,
  });
const row = (
  over: Partial<{ enabled: boolean; intervalMinutes: number | null; lastRunAt: Date | null }> = {},
) => ({
  key: "test-poll",
  enabled: true,
  intervalMinutes: null,
  lastRunAt: null,
  ...over,
});

describe("sourceSkipReason", () => {
  it("runs a built, switched-on poll source the plan includes", () => {
    expect(sourceSkipReason(poll(), row(), "GROWTH")).toBeNull();
    expect(sourceSkipReason(poll({ mode: "internal" }), row(), "ENTERPRISE")).toBeNull();
  });

  it("skips, in order: unknown, not built, not in the plan, switched off, webhook", () => {
    expect(sourceSkipReason(undefined, row(), "GROWTH")).toBe("UNKNOWN");
    expect(sourceSkipReason(poll({ built: false }), row({ enabled: false }), "STARTER")).toBe(
      "NOT_BUILT",
    );
    expect(sourceSkipReason(poll(), row({ enabled: false }), "STARTER")).toBe("NEEDS_UPGRADE");
    expect(sourceSkipReason(poll(), row({ enabled: false }), "GROWTH")).toBe("DISABLED");
    expect(sourceSkipReason(poll(), null, "GROWTH")).toBe("DISABLED");
    expect(sourceSkipReason(poll({ mode: "webhook" }), row(), "GROWTH")).toBe("WEBHOOK");
  });

  it("lets an 'all' source run on Starter", () => {
    expect(sourceSkipReason(poll({ plan: "ALL" }), row(), "STARTER")).toBeNull();
  });

  it("says why in a sentence, naming the plan an upgrade needs", () => {
    expect(skipMessage("NEEDS_UPGRADE", poll())).toBe("This source needs the Growth plan.");
    expect(skipMessage("NEEDS_UPGRADE")).toBe("This source needs the Growth plan.");
    for (const reason of ["UNKNOWN", "NOT_BUILT", "DISABLED", "WEBHOOK"] as const) {
      expect(skipMessage(reason).length).toBeGreaterThan(10);
    }
  });
});

describe("sourceDue", () => {
  it("is due on its first run and once its interval has passed", () => {
    expect(sourceDue(poll(), row(), AT)).toBe(true);
    expect(sourceDue(poll(), row({ lastRunAt: minutesAgo(59) }), AT)).toBe(false);
    expect(sourceDue(poll(), row({ lastRunAt: minutesAgo(60) }), AT)).toBe(true);
  });

  it("uses the organisation's own interval over the default", () => {
    expect(sourceInterval(poll(), row({ intervalMinutes: 15 }))).toBe(15);
    expect(sourceInterval(poll(), row({ intervalMinutes: 0 }))).toBe(60);
    expect(sourceDue(poll(), row({ intervalMinutes: 15, lastRunAt: minutesAgo(20) }), AT)).toBe(
      true,
    );
  });

  it("is never due for a webhook source", () => {
    expect(sourceInterval(poll({ mode: "webhook" }), row())).toBeNull();
    expect(sourceDue(poll({ mode: "webhook" }), row(), AT)).toBe(false);
  });

  it("runs a webhook source's follow-up work on its own interval (E13-12 pending fetches)", () => {
    const hook = poll({ mode: "webhook", defaultIntervalMinutes: null, followUpMinutes: 15 });
    expect(sourceSkipReason(hook, row(), "GROWTH")).toBeNull();
    // The organisation's poll interval does not apply to it.
    expect(sourceInterval(hook, row({ intervalMinutes: 600 }))).toBe(15);
    expect(sourceDue(hook, row({ lastRunAt: new Date(AT.getTime() - 14 * 60_000) }), AT)).toBe(
      false,
    );
    expect(sourceDue(hook, row({ lastRunAt: new Date(AT.getTime() - 15 * 60_000) }), AT)).toBe(
      true,
    );
  });
});

describe("sourcesToRun", () => {
  const defs: Record<string, AnySourceDefinition> = {
    due: poll({ key: "due" }),
    recent: poll({ key: "recent" }),
    off: poll({ key: "off" }),
    stub: poll({ key: "stub", built: false }),
    all: poll({ key: "all", plan: "ALL" }),
  };
  const rows = [
    { ...row(), key: "due" },
    { ...row({ lastRunAt: minutesAgo(5) }), key: "recent" },
    { ...row({ enabled: false }), key: "off" },
    { ...row(), key: "stub" },
    { ...row(), key: "all" },
    { ...row(), key: "gone" },
  ];

  it("runs the due, built, switched-on sources in the plan", () => {
    expect(sourcesToRun(rows, "GROWTH", AT, (k) => defs[k])).toEqual({
      run: ["due", "all"],
      needsUpgrade: [],
    });
  });

  it("marks switched-on Growth sources as needing an upgrade on Starter", () => {
    expect(sourcesToRun(rows, "STARTER", AT, (k) => defs[k])).toEqual({
      run: ["all"],
      needsUpgrade: ["due", "recent"],
    });
  });

  it("uses the registry by default: a stub and a webhook never run, a built source does", () => {
    const keys = ["tenders", "renewals", "web-form"].map((key) => ({ ...row(), key }));
    // renewals is built (E13-17); tenders is still a stub; web-form is a webhook.
    expect(sourcesToRun(keys, "ENTERPRISE", AT)).toEqual({ run: ["renewals"], needsUpgrade: [] });
  });
});

describe("sourceTemplate", () => {
  it("starts the built webhook channels on and the rest off, with default settings", () => {
    expect(sourceTemplate(sourceDefinition("web-form")!)).toEqual({
      key: "web-form",
      enabled: true,
      config: {},
    });
    expect(sourceTemplate(sourceDefinition("tenders")!).enabled).toBe(false);
    expect(sourceTemplate(poll()).enabled).toBe(false);
  });

  it("builds a not-built stub that never loads", () => {
    const stub = notBuilt({
      key: "s",
      label: "S",
      channel: null,
      mode: "internal",
      ticket: "E13-99",
      reviewFirst: false,
      plan: "ALL",
      defaultIntervalMinutes: 1440,
      fixtures: {},
    });
    expect(stub.built).toBe(false);
    expect(stub.load).toBeUndefined();
    expect(stub.configSchema.safeParse({ any: 1 }).success).toBe(true);
  });
});

describe("tallyOutcomes", () => {
  it("counts what ingestLead did with each item", () => {
    const outcomes: (IntakeOutcome | "FAILED")[] = [
      { kind: "CREATED", leadId: "a", status: "NEW" },
      { kind: "CREATED", leadId: "b" },
      { kind: "CREATED", leadId: "c", status: "SUGGESTED" },
      { kind: "CREATED", leadId: "d", status: "REJECTED" },
      { kind: "MERGED", leadId: "e" },
      { kind: "EXISTING_CONTACT", accountId: "x", contactId: "y", eventId: "z" },
      { kind: "DUPLICATE", leadId: "a" },
      { kind: "REJECTED", reason: "NO_CONTACT" },
      { kind: "SUPPRESSED", reason: "DO_NOT_CONTACT" },
      { kind: "SUPPRESSED", reason: "OPTED_OUT" },
      "FAILED",
    ];
    expect(tallyOutcomes(11, outcomes)).toEqual({
      fetched: 11,
      created: 2,
      suggested: 1,
      merged: 2,
      duplicate: 1,
      suppressed: 2,
      rejected: 3,
    });
  });
});

describe("run status and error", () => {
  it("is OK without an error and FAILED with one", () => {
    expect(runStatus(null)).toBe("OK");
    expect(runStatus("boom")).toBe("FAILED");
  });

  it("keeps an error short and never empty", () => {
    expect(runError(new Error("Provider down"))).toBe("Provider down");
    expect(runError("x".repeat(900))).toHaveLength(500);
    expect(runError(new Error("  "))).toBe("The source failed.");
  });
});

describe("runCapped", () => {
  /** Tasks that record how many run at once, overall and per group. */
  function tracked(groups: string[], fail: number[] = []) {
    let now = 0;
    let peak = 0;
    const perGroup = new Map<string, number>();
    const groupPeak = new Map<string, number>();
    const started: number[] = [];
    const tasks = groups.map((group, i) => ({
      group,
      run: async () => {
        started.push(i);
        now += 1;
        peak = Math.max(peak, now);
        perGroup.set(group, (perGroup.get(group) ?? 0) + 1);
        groupPeak.set(group, Math.max(groupPeak.get(group) ?? 0, perGroup.get(group)!));
        await new Promise((r) => setTimeout(r, 5));
        now -= 1;
        perGroup.set(group, perGroup.get(group)! - 1);
        if (fail.includes(i)) throw new Error(`task ${i}`);
        return i;
      },
    }));
    return { tasks, peak: () => peak, groupPeak, started };
  }

  it("never runs more than the global cap or the per-group cap at once", async () => {
    const t = tracked(["a", "a", "a", "a", "b", "b", "c"]);
    const out = await runCapped(t.tasks, { global: 3, perGroup: 2 });
    expect(out.map((r) => (r.status === "fulfilled" ? r.value : -1))).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
    expect(t.peak()).toBeLessThanOrEqual(3);
    for (const peak of t.groupPeak.values()) expect(peak).toBeLessThanOrEqual(2);
  });

  it("takes the groups in turn, so a busy one cannot starve the others", async () => {
    const t = tracked(["a", "a", "a", "a", "b", "c"]);
    await runCapped(t.tasks, { global: 1, perGroup: 1 });
    expect(t.started.slice(0, 3)).toEqual([0, 4, 5]);
  });

  it("keeps going when a task fails", async () => {
    const t = tracked(["a", "b", "a"], [0]);
    const out = await runCapped(t.tasks, { global: 2, perGroup: 1 });
    expect(out[0]!.status).toBe("rejected");
    expect(out[1]).toEqual({ status: "fulfilled", value: 1 });
    expect(out[2]).toEqual({ status: "fulfilled", value: 2 });
  });

  it("returns at once with no tasks and treats caps under 1 as 1", async () => {
    expect(await runCapped([], { global: 2, perGroup: 1 })).toEqual([]);
    const t = tracked(["a", "a"]);
    await runCapped(t.tasks, { global: 0, perGroup: 0 });
    expect(t.peak()).toBe(1);
  });
});
