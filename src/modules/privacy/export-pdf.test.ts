import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { fieldLabel, readableFields } from "./export-pdf";

// E21-22: the PDF export shows a person's data in words they can read.
const fmt = { day: (d: Date) => d.toISOString().slice(0, 10), money: (n: number) => `K${n / 100}` };

describe("fieldLabel", () => {
  it("turns a field name into words", () => {
    expect(fieldLabel("consentMarketing")).toBe("Consent marketing");
    expect(fieldLabel("email")).toBe("Email");
    expect(fieldLabel("nextDueAt")).toBe("Next due at");
  });
});

describe("readableFields", () => {
  it("keeps plain values in order, without ids, empty values and nested rows", () => {
    expect(
      readableFields(
        {
          id: "c_1",
          accountId: "a_1",
          organisationId: "org_1",
          firstName: "Ruth",
          email: "ruth@example.test",
          phone: null,
          title: "",
          consentMarketing: false,
          createdAt: new Date("2026-03-01T10:00:00.000Z"),
          updatedAt: new Date("2026-03-02T10:00:00.000Z"),
          customFields: { shoe: 42 },
          lines: [{ description: "x" }],
          signedPdfKey: "s3/key",
        },
        fmt,
      ),
    ).toEqual([
      ["First name", "Ruth"],
      ["Email", "ruth@example.test"],
      ["Consent marketing", "No"],
      ["Created at", "2026-03-01"],
    ]);
  });

  it("shows amounts in the main unit and other numbers as they are", () => {
    expect(readableFields({ amount: 25_000, quantity: 3 }, fmt, ["amount"])).toEqual([
      ["Amount", "K250"],
      ["Quantity", "3"],
    ]);
  });
});
