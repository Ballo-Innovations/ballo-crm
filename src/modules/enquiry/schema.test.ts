import { describe, expect, it } from "vitest";

import { fieldErrors } from "@/lib/validation";

import { callChangeSchema, ENQUIRY_MESSAGES, enquirySchema } from "./schema";

// The public form's rules (page review option C), run in the browser and again on the server.
const errorsOf = (raw: unknown) => {
  const r = enquirySchema.safeParse(raw);
  return r.success ? {} : fieldErrors(r.error);
};

describe("enquirySchema", () => {
  it("asks a call request for a number and a name, and nothing else", () => {
    expect(errorsOf({ path: "call", contactName: "", phone: "" })).toEqual({
      contactName: ENQUIRY_MESSAGES.name,
      phone: ENQUIRY_MESSAGES.phone,
    });
    expect(
      enquirySchema.parse({ path: "call", contactName: " Mutale Bwalya ", phone: "97 555 0142" }),
    ).toMatchObject({
      path: "call",
      contactName: "Mutale Bwalya",
      phone: "97 555 0142",
      when: "ASAP",
      consent: false,
    });
  });

  it("refuses a number nobody can call", () => {
    expect(errorsOf({ path: "call", contactName: "Mutale", phone: "12345" })).toEqual({
      phone: ENQUIRY_MESSAGES.phoneBad,
    });
    // A Zambian number has nine digits after +260.
    expect(errorsOf({ path: "call", contactName: "Mutale", phone: "+260 97 555 01" })).toEqual({
      phone: ENQUIRY_MESSAGES.phoneBad,
    });
    expect(errorsOf({ path: "call", contactName: "Mutale", phone: "+44 20 7946 0000" })).toEqual(
      {},
    );
  });

  it("asks an email for an address it can answer, with the company optional", () => {
    expect(errorsOf({ path: "email", contactName: "Ruth" })).toEqual({
      email: ENQUIRY_MESSAGES.email,
    });
    expect(errorsOf({ contactName: "Ruth", email: "ruth@" })).toEqual({
      email: ENQUIRY_MESSAGES.emailBad,
    });
    expect(errorsOf({ contactName: "Ruth", email: "ruth@kafue-solar.co.zm", company: "" })).toEqual(
      {},
    );
  });

  it("takes a grade only from the school's list", () => {
    expect(errorsOf({ contactName: "Patrick", email: "p@zedmail.co.zm", grade: "Form 1" })).toEqual(
      {},
    );
    expect(errorsOf({ contactName: "Patrick", email: "p@zedmail.co.zm", grade: "Year 9" })).toEqual(
      { grade: ENQUIRY_MESSAGES.grade },
    );
  });

  it("reads the tick box and falls back to the defaults for unknown choices", () => {
    const v = enquirySchema.parse({
      path: "post",
      contactName: "Ruth",
      email: "ruth@kafue-solar.co.zm",
      when: "MIDNIGHT",
      consent: "on",
    });
    expect(v).toMatchObject({ path: "email", when: "ASAP", consent: true });
  });
});

describe("callChangeSchema", () => {
  it("needs a number it can call", () => {
    const missing = callChangeSchema.safeParse({ contactName: "Mutale", phone: " " });
    expect(missing.success ? {} : fieldErrors(missing.error)).toEqual({
      phone: ENQUIRY_MESSAGES.phone,
    });
    const bad = callChangeSchema.safeParse({ contactName: "Mutale", phone: "0977" });
    expect(bad.success ? {} : fieldErrors(bad.error)).toEqual({ phone: ENQUIRY_MESSAGES.phoneBad });
    expect(
      callChangeSchema.parse({ contactName: "Mutale", phone: "0977 555 123", when: "AFTERNOON" }),
    ).toEqual({ contactName: "Mutale", phone: "0977 555 123", when: "AFTERNOON" });
  });
});
