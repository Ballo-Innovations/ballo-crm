import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/llm", () => ({ classifyText: vi.fn(), generateNarrativeResult: vi.fn() }));
vi.mock("@/modules/tasks/mutations", () => ({ createTask: vi.fn() }));

const { NEXT_STEPS, REPLY_LABELS, ruleTriage } = await import("./replies");

describe("ruleTriage", () => {
  it.each([
    ["STOP", "UNSUBSCRIBE"],
    ["Please remove me from your list", "UNSUBSCRIBE"],
    ["I no longer work there, speak to Mary", "WRONG_PERSON"],
    ["Not now, maybe next quarter", "NOT_NOW"],
    ["Yes, sounds good. Call me tomorrow", "INTERESTED"],
    ["How much is the 100 Mbps line?", "QUESTION"],
    ["Ok", "OTHER"],
  ])("%s is %s", (text, label) => {
    expect(ruleTriage(text)).toBe(label);
  });
});

describe("NEXT_STEPS", () => {
  it("has steps for every label, and a task for each task step", () => {
    for (const l of REPLY_LABELS) {
      expect(NEXT_STEPS[l]).toBeDefined();
      for (const s of NEXT_STEPS[l]) if (s.task) expect(s.task.inDays).toBeGreaterThan(0);
    }
    expect(NEXT_STEPS.UNSUBSCRIBE).toEqual([]);
  });
});
