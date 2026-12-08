import { describe, expect, it } from "vitest";

import leads from "./fixtures/leads.json";
import webhook from "./fixtures/webhook.json";
import {
  fieldRole,
  graphLeadSchema,
  leadgenRefs,
  mapLeadAd,
  MAX_FETCH_ATTEMPTS,
  pendingAfterFailure,
  pendingOf,
  questionLabel,
  withPending,
} from "./mapping";

// E13-12 acceptance criteria, pure parts:
// - the leadgen callback names the form by leadgen id (read from the recorded webhook fixture);
// - standard and custom fields map to company, name, email, phone and message; channel ADS,
//   campaign from the ad and form names, channelRef from the leadgen id;
// - unmapped answers are kept on the lead notes (the message, which intake stores on notes);
// - a failed fetch is kept as a pending id to retry, with the rest of the settings untouched.

const AT = new Date("2026-12-03T10:00:00.000Z");
const lead = (id: keyof typeof leads) => graphLeadSchema.parse(leads[id]);

describe("leadgenRefs", () => {
  it("reads the leadgen id, page, form and ad from the recorded callback", () => {
    expect(leadgenRefs(webhook)).toEqual([
      {
        leadgenId: "990000000000001",
        pageId: "100200300400500",
        formId: "811000000000001",
        adId: "238500000000001",
        createdTime: 1796284800,
      },
    ]);
  });

  it("names each leadgen id once and skips changes of other fields", () => {
    const value = { leadgen_id: "1", page_id: "p" };
    const refs = leadgenRefs({
      object: "page",
      entry: [
        {
          id: "p",
          changes: [
            { field: "leadgen", value },
            { field: "leadgen", value },
            { field: "feed", value: { leadgen_id: "2" } },
            { field: "leadgen", value: { form_id: "no id" } },
          ],
        },
        { id: "q", changes: [{ field: "leadgen", value: { leadgen_id: 3 } }] },
      ],
    });
    expect(refs.map((r) => [r.leadgenId, r.pageId])).toEqual([
      ["1", "p"],
      ["3", "q"],
    ]);
  });

  it("refuses a payload that is not a Meta callback", () => {
    expect(() => leadgenRefs({ hello: "world" })).toThrow(/no entry list/);
    expect(() => leadgenRefs(undefined)).toThrow();
  });
});

describe("mapLeadAd", () => {
  it("maps standard and custom questions and keeps unmapped answers on the notes", () => {
    const item = mapLeadAd(lead("990000000000001"));
    expect(item).toMatchObject({
      channel: "ADS",
      channelRef: "990000000000001",
      company: "Kitwe Copper Haulage Ltd",
      contactName: "Mwila Banda",
      email: "mwila.banda@kitwe-copper-haulage.example.zm",
      phone: "+260 97 1234567",
      campaign: "Business fibre Copperbelt / Fibre quote request",
      confidence: 85,
    });
    expect(item.message).toBe(
      [
        "Fibre for our depot and two branch offices",
        "",
        "Other answers:",
        "- Job title: Operations manager",
        "- How many sites: 3",
        "",
        "Form on Facebook.",
      ].join("\n"),
    );
  });

  it("joins first and last name and reads work email, work phone and a message question", () => {
    const item = mapLeadAd(lead("990000000000002"));
    expect(item).toMatchObject({
      company: "Lusaka Grain Traders",
      contactName: "Chanda Phiri",
      email: "chanda@lusaka-grain-traders.example.zm",
      phone: "0966 555 123",
      message: "Please call me about backup for 40 laptops\n\nForm on Instagram.",
      campaign: "Cloud backup Lusaka / Backup call back",
    });
  });

  it("maps custom questions that name a lead field", () => {
    expect(fieldRole("What is your company name?")).toBe("company");
    expect(fieldRole("Business e-mail")).toBe("email");
    expect(fieldRole("Your business email")).toBe("email");
    expect(fieldRole("Best email to reach you")).toBe("email");
    expect(fieldRole("WhatsApp number")).toBe("phone");
    expect(fieldRole("How can we help?")).toBe("message");
    expect(fieldRole("Job title")).toBe(null);
    expect(questionLabel("how_many_sites?")).toBe("How many sites");
  });

  it("falls back to the campaign name, and scores a form without a company lower", () => {
    const item = mapLeadAd(
      graphLeadSchema.parse({
        id: "77",
        campaign_name: "Fibre Q4",
        field_data: [
          { name: "full_name", values: ["Bwalya Mulenga"] },
          { name: "phone_number", values: ["0977000111"] },
          { name: "empty", values: ["  "] },
        ],
      }),
    );
    expect(item).toMatchObject({ channelRef: "77", campaign: "Fibre Q4", company: null });
    expect(item.confidence).toBe(40);
    expect(item.message).toBeNull();
  });
});

describe("pending ids", () => {
  const ref = leadgenRefs(webhook)[0]!;

  it("a failed fetch becomes a pending id, and each retry counts an attempt", () => {
    const first = pendingAfterFailure(ref, "Service temporarily unavailable", AT)!;
    expect(first).toMatchObject({
      leadgenId: "990000000000001",
      attempts: 1,
      lastError: "Service temporarily unavailable",
      firstSeenAt: AT.toISOString(),
    });
    const later = new Date(AT.getTime() + 15 * 60_000);
    const second = pendingAfterFailure(first, "Still down", later)!;
    expect(second).toMatchObject({ attempts: 2, firstSeenAt: AT.toISOString() });
  });

  it("is given up after the last attempt", () => {
    const tired = { ...pendingAfterFailure(ref, "x", AT)!, attempts: MAX_FETCH_ATTEMPTS - 1 };
    expect(pendingAfterFailure(tired, "x", AT)).toBeNull();
  });

  it("is stored on the config next to the other settings, and unreadable rows are dropped", () => {
    const p = pendingAfterFailure(ref, "x", AT)!;
    const config = withPending({ other: true }, [p]);
    expect(config).toEqual({ other: true, pending: [p] });
    expect(pendingOf(config)).toEqual([p]);
    expect(pendingOf({ pending: [{ nope: 1 }, p] })).toEqual([p]);
    expect(pendingOf({})).toEqual([]);
    expect(pendingOf(null)).toEqual([]);
  });
});
