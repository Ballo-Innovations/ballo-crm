import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";

import { activityInputSchema } from "./types";

// E1-06: logging a note, call or meeting on a deal.

function fields(raw: Record<string, string>): Record<string, string> {
  try {
    parseInput(activityInputSchema, raw);
  } catch (e) {
    if (e instanceof AppError) return e.fields ?? {};
    throw e;
  }
  throw new Error("expected a validation error");
}

describe("activityInputSchema", () => {
  it("takes a call with a summary, notes, a contact and a date", () => {
    const v = parseInput(activityInputSchema, {
      type: "CALL",
      title: " Agreed pricing ",
      body: "Wants a 3-year term",
      contactId: "c1",
      occurredAt: "2026-11-20",
    });
    expect(v).toMatchObject({
      type: "CALL",
      title: "Agreed pricing",
      body: "Wants a 3-year term",
      contactId: "c1",
    });
    expect(v.occurredAt?.toISOString()).toBe("2026-11-20T10:00:00.000Z");
  });

  it("leaves the optional parts empty and the date unset when blank", () => {
    const v = parseInput(activityInputSchema, {
      type: "NOTE",
      title: "Called back",
      body: "",
      contactId: "",
      occurredAt: "",
    });
    expect(v).toMatchObject({ body: null, contactId: null, occurredAt: null });
  });

  it("offers only note, call and meeting", () => {
    expect(fields({ type: "DEMO", title: "x" }).type).toBe("Pick note, call or meeting.");
  });

  it("needs a summary", () => {
    expect(fields({ type: "NOTE", title: "  " }).title).toBe("Say what happened, in a few words.");
  });

  it("refuses a date in the future", () => {
    expect(fields({ type: "NOTE", title: "x", occurredAt: "2999-01-01" }).occurredAt).toBe(
      "Pick today or an earlier date.",
    );
  });
});
