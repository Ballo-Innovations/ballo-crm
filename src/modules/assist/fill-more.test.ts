import { describe, expect, it } from "vitest";

import { planFromGoal, quoteDiscountAmount, rulesFillMore } from "./service";

const now = new Date("2026-12-06T10:00:00Z");
const ctx = {
  now,
  accounts: [
    {
      id: "a1",
      name: "Kafue Agro Ltd",
      contacts: [
        { id: "c1", name: "Mutale Banda" },
        { id: "c2", name: "Chanda Phiri" },
      ],
      opportunities: [{ id: "o1", name: "SD-WAN x 6" }],
    },
  ],
  catalogue: [
    { code: "FIB-100", name: "Fibre 100 Mbps" },
    { code: "RTR-M", name: "Managed router" },
  ],
  teams: [{ id: "t1", name: "Natasha's team" }],
};

describe("rulesFillMore: account", () => {
  it("reads the company, website, town, staff and sites", () => {
    const v = rulesFillMore(
      "account",
      "Hi, Mutale here from Kafue Agro Ltd in Kabwe (kafueagro.co.zm). We have 6 depots and about 420 staff.",
      ctx,
    );
    expect(v).toEqual({
      name: "Kafue Agro Ltd",
      website: "kafueagro.co.zm",
      city: "Kabwe",
      employees: "420",
      sites: "6",
    });
  });

  it("takes the website from a work email but not from a free mail address", () => {
    expect(rulesFillMore("account", "write to m.banda@kafueagro.co.zm", ctx).website).toBe(
      "kafueagro.co.zm",
    );
    expect(rulesFillMore("account", "write to mbanda@gmail.com", ctx).website).toBeUndefined();
  });
});

describe("rulesFillMore: contact", () => {
  it("reads a signature, with influence from the title", () => {
    const v = rulesFillMore(
      "contact",
      "Kind regards,\nChanda Phiri\nChief Financial Officer | Kafue Agro Ltd\n+260 966 555 120 | c.phiri@kafueagro.co.zm",
      ctx,
    );
    expect(v).toMatchObject({
      firstName: "Chanda",
      lastName: "Phiri",
      title: "Chief Financial Officer",
      phone: "+260 966 555 120",
      email: "c.phiri@kafueagro.co.zm",
      influence: "5",
    });
  });

  it("does not take a company for a person", () => {
    const v = rulesFillMore(
      "contact",
      "Hi, Mutale here from Kafue Agro Ltd in Kabwe (kafueagro.co.zm).",
      ctx,
    );
    expect(v.firstName).toBeUndefined();
    expect(v.lastName).toBeUndefined();
  });

  it("reads a stance when the text gives one", () => {
    expect(
      rulesFillMore("contact", "Grace Tembo, Ops Manager, a strong supporter", ctx),
    ).toMatchObject({ firstName: "Grace", lastName: "Tembo", stance: "SUPPORTER", influence: "3" });
  });
});

describe("rulesFillMore: engagement", () => {
  it("reads the type, account, people, deal, date and title", () => {
    const v = rulesFillMore(
      "engagement",
      "Met Mutale Banda at Kafue Agro yesterday about the SD-WAN x 6 deal. They want a quote by Friday.",
      ctx,
    );
    expect(v).toMatchObject({
      type: "MEETING",
      accountId: "a1",
      contactId: "c1",
      opportunityId: "o1",
      date: "2026-12-05",
      title: "Met Mutale Banda at Kafue Agro yesterday about the SD-WAN x 6 deal",
    });
    expect(v.body).toContain("quote by Friday");
  });

  it("leaves the type unset for a call, which is not a loggable type", () => {
    expect(rulesFillMore("engagement", "Called Kafue Agro today", ctx).type).toBeUndefined();
  });
});

describe("rulesFillMore: quote", () => {
  it("reads products, quantity, term, discount and valid until", () => {
    const v = rulesFillMore(
      "quote",
      "40 fibre 100 mbps and 40 managed router, three years, 8% off, valid until 31 January",
      ctx,
    );
    expect(JSON.parse(v.lines!)).toEqual([
      { productCode: "FIB-100", quantity: "40", termMonths: "36", discountPct: "8" },
      { productCode: "RTR-M", quantity: "40", termMonths: "36", discountPct: "8" },
    ]);
    expect(v.validUntil).toBe("2027-01-31");
  });

  it("turns a percentage into the line's discount amount, in main units", () => {
    expect(quoteDiscountAmount(152_000_00, 8, "ZMW")).toBe("12160");
    expect(quoteDiscountAmount(0, 8, "ZMW")).toBe("");
  });
});

describe("rulesFillMore: invite", () => {
  it("reads the person, email, role and team", () => {
    expect(
      rulesFillMore(
        "invite",
        "add Peter Zulu peter@luangwanet.co.zm as a sales manager in Natasha's team",
        ctx,
      ),
    ).toEqual({
      name: "Peter Zulu",
      email: "peter@luangwanet.co.zm",
      role: "MANAGER",
      teamId: "t1",
    });
  });

  it("reads read-only roles", () => {
    expect(rulesFillMore("invite", "joseph@luangwanet.co.zm finance, read only", ctx).role).toBe(
      "READONLY",
    );
  });
});

describe("planFromGoal", () => {
  it("picks the campaign the goal describes, and a channel it names", () => {
    expect(planFromGoal("Remind customers whose contracts renew soon, by email")).toMatchObject({
      playKey: "renewals",
      channel: "email",
      audience: "contacts",
    });
    expect(planFromGoal("Restart the stalled deals")).toMatchObject({ playKey: "stalled_deals" });
  });

  it("falls back to filters when no campaign fits", () => {
    expect(planFromGoal("Tell qualified leads about our new 3-year pricing on WhatsApp")).toEqual({
      playKey: null,
      audience: "leads",
      channel: "whatsapp",
      tier: null,
      leadStatus: "QUALIFIED",
    });
  });
});
