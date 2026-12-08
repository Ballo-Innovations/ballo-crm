import { LeadChannel } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { TRIAGE_EXAMPLES } from "./ai-fixtures";
import { triageByRules } from "./ai/service";
import {
  TRIAGE_KEY,
  TRIAGE_LABEL,
  TRIAGE_OUTCOME,
  enrichedFields,
  readTriage,
  serviceByRules,
  townByRules,
  triageOutcome,
  triageText,
} from "./service";

// E13-28: the pure part of triage. Which leads are triaged, what each label does, the rules
// table in English, Bemba, Nyanja and mixed messages, and where the deciding words are kept.

const AT = "2026-12-08T08:00:00.000Z";
const IN = (body: string) => ({
  direction: "IN" as const,
  body,
  externalId: null,
  sentAt: new Date(AT),
});

describe("which leads are triaged", () => {
  const msg = "We need fibre in Ndola";
  it.each(["EMAIL", "SMS", "WHATSAPP", "FACEBOOK", "INSTAGRAM", "X", "CHAT", "PHONE"] as const)(
    "an inbound %s message is triaged",
    (channel) => {
      expect(triageText({ channel, kind: "NEW_BUSINESS", messages: [IN(msg)] })).toBe(msg);
    },
  );

  it.each([
    "MANUAL",
    "WEB_FORM",
    "API",
    "ADS",
    "LINKEDIN",
    "TIKTOK",
    "EVENT",
    "REFERRAL",
    "IMPORT",
  ] as const)("a %s submission skips triage", (channel) => {
    expect(triageText({ channel, kind: "NEW_BUSINESS", messages: [IN(msg)] })).toBeNull();
  });

  it.each(["TENDER", "WEB", "NEWS", "REGISTRY", "SIGNAL", "CALENDAR"] as const)(
    "an item a %s source found skips triage",
    (channel) => {
      expect(triageText({ channel, kind: "NEW_BUSINESS", messages: [IN(msg)] })).toBeNull();
    },
  );

  it.each(["RENEWAL", "EXPANSION", "WINBACK"] as const)(
    "an internal %s lead skips triage",
    (kind) => {
      expect(triageText({ channel: "SMS", kind, messages: [IN(msg)] })).toBeNull();
    },
  );

  it("a message lead with no inbound words is not triaged", () => {
    expect(triageText({ channel: "SMS", kind: "NEW_BUSINESS", messages: [] })).toBeNull();
    expect(
      triageText({
        channel: "SMS",
        kind: "NEW_BUSINESS",
        messages: [{ ...IN("Thanks for writing"), direction: "OUT" }, IN("   ")],
      }),
    ).toBeNull();
  });

  it("reads every inbound message of the conversation, in order", () => {
    expect(
      triageText({
        channel: "WHATSAPP",
        kind: "NEW_BUSINESS",
        messages: [IN("Hello"), IN("Price?")],
      }),
    ).toBe("Hello\nPrice?");
  });

  it("every channel is either triaged or skipped on purpose", () => {
    const triaged = Object.values(LeadChannel).filter(
      (channel) => triageText({ channel, kind: "NEW_BUSINESS", messages: [IN(msg)] }) !== null,
    );
    expect(triaged.sort()).toEqual(
      ["CHAT", "EMAIL", "FACEBOOK", "INSTAGRAM", "PHONE", "SMS", "WHATSAPP", "X"].sort(),
    );
  });
});

describe("what each label does (the outcome table)", () => {
  it("has a row for every label", () => {
    expect(Object.keys(TRIAGE_OUTCOME).sort()).toEqual(
      ["JOB_SEEKER", "SALES", "SPAM", "SUPPLIER", "SUPPORT"].sort(),
    );
  });

  it("a sales enquiry carries on unchanged", () => {
    expect(triageOutcome("SALES", { accountId: null })).toEqual({
      reject: null,
      logOnAccount: false,
    });
    expect(triageOutcome("SALES", { accountId: "acc1" })).toEqual({
      reject: null,
      logOnAccount: false,
    });
  });

  it("support from a known account is logged on it, and the lead is kept as Rejected", () => {
    expect(triageOutcome("SUPPORT", { accountId: "acc1" })).toEqual({
      reject: "Support request, logged on the account",
      logOnAccount: true,
    });
  });

  it.each([
    ["SUPPORT", "Support request"],
    ["SUPPLIER", "Supplier offer"],
    ["JOB_SEEKER", "Job seeker"],
    ["SPAM", "Spam"],
  ] as const)("%s from anyone else is Rejected with its label as the reason", (label, reason) => {
    expect(triageOutcome(label, { accountId: null })).toEqual({
      reject: reason,
      logOnAccount: false,
    });
  });

  it("only support is ever logged on an account", () => {
    for (const label of ["SUPPLIER", "JOB_SEEKER", "SPAM"] as const) {
      expect(triageOutcome(label, { accountId: "acc1" }).logOnAccount).toBe(false);
    }
  });

  it("names every label in plain words", () => {
    expect(TRIAGE_LABEL).toEqual({
      SALES: "Sales enquiry",
      SUPPORT: "Support request",
      SUPPLIER: "Supplier offer",
      JOB_SEEKER: "Job seeker",
      SPAM: "Spam",
    });
  });
});

describe("the rules table decides with Brutus off", () => {
  it.each(TRIAGE_EXAMPLES.map((e) => [e.id, e.lang, e.text, e.expected] as const))(
    "%s (%s) is labelled by the rules alone",
    (_id, _lang, text, expected) => {
      const out = triageByRules(text);
      expect(out.label).toBe(expected);
      // The deciding words are the message's own.
      if (out.quote) expect(text.toLowerCase()).toContain(out.quote.toLowerCase());
    },
  );

  it("the fixtures hold each language and every label", () => {
    const langs = new Set(TRIAGE_EXAMPLES.map((e) => e.lang));
    expect([...langs].sort()).toEqual(["bem", "en", "mixed", "nya"]);
    for (const lang of langs) {
      const labels = new Set(TRIAGE_EXAMPLES.filter((e) => e.lang === lang).map((e) => e.expected));
      expect(labels.has("SALES")).toBe(true);
      expect(labels.has("SUPPORT") || lang === "mixed").toBe(true);
    }
  });

  it.each([
    ["Tulefwaya ubwafwilisho, internet yesu tayalebomba.", "SUPPORT"],
    ["Chonde tithandizeni, intaneti sizikugwira.", "SUPPORT"],
    ["Natulefwaya ukushitako fibre ku Mansa, mutengo ni shinga?", "SALES"],
    ["Pepani, rauta yathu yaonongeka.", "SUPPORT"],
  ] as const)("Bemba and Nyanja buying and support words: %s", (text, label) => {
    expect(triageByRules(text).label).toBe(label);
  });
});

describe("where the label and its words are kept", () => {
  it("reads the label and quote back from the lead's enrichment", () => {
    const enrichment = {
      [TRIAGE_KEY]: { value: "SUPPORT", quote: "not working", at: AT },
      town: { value: "Ndola", quote: "in Ndola", at: AT },
    };
    expect(readTriage(enrichment)).toEqual({ label: "SUPPORT", quote: "not working" });
  });

  it("is null for a lead that was never triaged or holds something else there", () => {
    expect(readTriage({})).toBeNull();
    expect(readTriage(null)).toBeNull();
    expect(readTriage({ [TRIAGE_KEY]: { value: "BILLING", quote: "x", at: AT } })).toBeNull();
  });

  it("keeps a rules decision with no deciding words", () => {
    expect(readTriage({ [TRIAGE_KEY]: { value: "SALES", quote: null, at: AT } })).toEqual({
      label: "SALES",
      quote: null,
    });
  });

  it("is not listed with the fields found about the company", () => {
    const fields = enrichedFields({
      [TRIAGE_KEY]: { value: "SALES", quote: "we need", at: AT },
      town: { value: "Ndola", quote: "in Ndola", at: AT },
    });
    expect(fields.map((f) => f.field)).toEqual(["town"]);
  });
});

describe("town and service from the message by rules", () => {
  it("finds a Zambian town, with the words it was in", () => {
    expect(townByRules("We need fibre to our office in Kitwe please.", [])).toEqual({
      value: "Kitwe",
      quote: "Kitwe",
    });
  });

  it("finds a town from the organisation's own list", () => {
    expect(townByRules("Branch at Chirundu needs internet", ["Chirundu"])).toEqual({
      value: "Chirundu",
      quote: "Chirundu",
    });
  });

  it("finds nothing when no town is named", () => {
    expect(townByRules("We need fibre", [])).toBeNull();
  });

  it("finds the service asked for from the organisation's products, by name or code", () => {
    const products = [
      { code: "FIB", name: "Fibre Internet" },
      { code: "COLO", name: "Colocation" },
    ];
    expect(serviceByRules("Need colocation for 2 racks", products)).toEqual({
      value: "Colocation",
      quote: "colocation",
    });
    expect(serviceByRules("Quote for FIB 50 Mbps", products)).toEqual({
      value: "Fibre Internet",
      quote: "FIB",
    });
    expect(serviceByRules("Need a quote", products)).toBeNull();
  });
});
