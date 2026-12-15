import { describe, expect, it } from "vitest";

import {
  OUTCOME_LABEL,
  callMeta,
  callSummary,
  canLeaveVoicemail,
  dedupeByPhone,
  listProgress,
  nextInList,
  startOf,
  suggestedTask,
  withNote,
} from "./service";
import type { CallListItem } from "./types";

// E14-11: what a logged call says, and how a call list moves on.

describe("callSummary", () => {
  it("says how the call ended, with its length when it was answered", () => {
    expect(callSummary({ ended: true, outcome: "ANSWERED", durationSeconds: 200 })).toBe(
      "Answered · 3m 20s",
    );
    expect(callSummary({ ended: true, outcome: "ANSWERED" })).toBe("Answered");
    expect(callSummary({ ended: true, outcome: "NO_ANSWER", durationSeconds: 0 })).toBe(
      "No answer",
    );
    expect(callSummary({ ended: true, outcome: "BUSY" })).toBe("Busy");
  });
  it("says when the saved message was left, and when the call is still ringing", () => {
    expect(callSummary({ ended: true, outcome: "VOICEMAIL", voicemailLeft: true })).toBe(
      "Voicemail · message left",
    );
    expect(callSummary({ ended: false })).toBe("Ringing");
  });
  it("a call with no outcome word that has ended reads as answered", () => {
    expect(callSummary({ durationSeconds: 61 })).toBe("Answered · 1m 1s");
  });
  it("has a label for each outcome", () => {
    expect(OUTCOME_LABEL).toEqual({
      ANSWERED: "Answered",
      NO_ANSWER: "No answer",
      BUSY: "Busy",
      VOICEMAIL: "Voicemail",
    });
  });
});

describe("callMeta and startOf", () => {
  const at = new Date("2031-03-05T08:00:00.000Z");
  it("keeps the start, length and outcome, with no outcome while it rings", () => {
    expect(
      callMeta({ callId: "c1", ended: true, outcome: "BUSY", durationSeconds: 0 }, at, "log1"),
    ).toEqual({
      callId: "c1",
      direction: "OUT",
      startedAt: "2031-03-05T08:00:00.000Z",
      ended: true,
      outcome: "BUSY",
      durationSeconds: 0,
      voicemailLeft: false,
      integrationLogId: "log1",
    });
    expect(callMeta({ callId: "c2", ended: false }, at, null)).toMatchObject({
      ended: false,
      outcome: null,
      durationSeconds: null,
    });
    expect(callMeta({ callId: "c3" }, at, null)).toMatchObject({
      ended: true,
      outcome: "ANSWERED",
    });
  });
  it("uses the provider's start time when it is near ours, else now", () => {
    const now = new Date("2031-03-05T08:00:30.000Z");
    expect(startOf({ callId: "c", startedAt: "2031-03-05T08:00:00.000Z" }, now)).toEqual(at);
    expect(startOf({ callId: "c", startedAt: "2026-01-01T00:00:00.000Z" }, now)).toEqual(now);
    expect(startOf({ callId: "c", startedAt: "not a date" }, now)).toEqual(now);
    expect(startOf({ callId: "c" }, now)).toEqual(now);
  });
});

describe("wrap-up", () => {
  it("puts the note under the outcome line", () => {
    expect(withNote("Answered · 3m 20s", "  Wants the quote by Friday. ")).toBe(
      "Answered · 3m 20s\nWants the quote by Friday.",
    );
    expect(withNote("Busy", "  ")).toBe("Busy");
    expect(withNote("Busy", undefined)).toBe("Busy");
  });
  it("suggests the task that most often follows the outcome", () => {
    expect(suggestedTask("ANSWERED", "Mwila")).toBe("Follow up with Mwila");
    expect(suggestedTask("NO_ANSWER", "Mwila")).toBe("Call Mwila again");
    expect(suggestedTask("BUSY", "Mwila")).toBe("Call Mwila again");
    expect(suggestedTask("VOICEMAIL", "Mwila")).toBe("Call Mwila again");
  });
  it("a message can be left only where the provider can and one is saved", () => {
    expect(canLeaveVoicemail(true, "Call me back.")).toBe(true);
    expect(canLeaveVoicemail(false, "Call me back.")).toBe(false);
    expect(canLeaveVoicemail(true, "  ")).toBe(false);
    expect(canLeaveVoicemail(true, null)).toBe(false);
  });
});

const item = (key: string, phone: string, blocked = false): CallListItem => ({
  key,
  target: { type: "lead", id: key },
  name: key,
  about: null,
  phone,
  task: null,
  blocked,
});

describe("the call list", () => {
  const list = [
    item("a", "+260971000001"),
    item("b", "+260971000002", true),
    item("c", "+260971000003"),
  ];
  it("starts at the first person who can be called and skips the blocked", () => {
    expect(nextInList(list, null)?.key).toBe("a");
    expect(nextInList(list, "a")?.key).toBe("c");
    expect(nextInList(list, "c")).toBeNull();
    expect(nextInList([item("x", "1", true)], null)).toBeNull();
    expect(nextInList(list, "not in the list")).toBeNull();
  });
  it("counts progress among the people who can be called", () => {
    expect(listProgress(list, "a")).toEqual({ position: 1, total: 2 });
    expect(listProgress(list, "c")).toEqual({ position: 2, total: 2 });
  });
  it("calls one number once, however it is written", () => {
    const twice = [
      item("a", "+260 97 100 0001"),
      item("b", "+260971000001"),
      item("c", "+260971000003"),
    ];
    expect(dedupeByPhone(twice).map((i) => i.key)).toEqual(["a", "c"]);
  });
});
