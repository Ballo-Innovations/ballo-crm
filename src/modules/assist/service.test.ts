import { describe, expect, it } from "vitest";

import {
  amountRange,
  dealChecks,
  dealDuplicate,
  decodeFill,
  defaultCloseDate,
  encodeFill,
  formHrefFor,
  leadChecks,
  matchOption,
  matchProducts,
  mergeFill,
  parseCloseDate,
  parseKwacha,
  rulesFill,
  typicalCycleDays,
} from "./service";
import type { DealHints } from "./types";

// E5-10 to E5-14: smart forms. Rules only; Brutus is tested through fillForm with a fake.

const NOW = new Date("2026-12-03T10:00:00Z");
const DAY = 86_400_000;

describe("parseKwacha", () => {
  it("reads kwacha written the ways people write it", () => {
    expect(parseKwacha("K250k")).toBe(250_000);
    expect(parseKwacha("K 1.2M a year")).toBe(1_200_000);
    expect(parseKwacha("ZMW 40 000")).toBe(40_000);
    expect(parseKwacha("worth 250,000 kwacha")).toBe(250_000);
    expect(parseKwacha("K2.5 million")).toBe(2_500_000);
    expect(parseKwacha("K 75,500.50")).toBe(75_500.5);
  });
  it("ignores text without a kwacha amount", () => {
    expect(parseKwacha("call me on 0977 123 456")).toBeNull();
    expect(parseKwacha("in 3 months")).toBeNull();
    expect(parseKwacha("")).toBeNull();
  });
});

describe("parseCloseDate", () => {
  it("reads ISO and written dates", () => {
    expect(parseCloseDate("closing 2027-03-15", NOW)).toBe("2027-03-15");
    expect(parseCloseDate("by 15 March 2027", NOW)).toBe("2027-03-15");
    expect(parseCloseDate("by March 15, 2027", NOW)).toBe("2027-03-15");
  });
  it("puts a month with no year in the next twelve months", () => {
    expect(parseCloseDate("signing 20 January", NOW)).toBe("2027-01-20");
    expect(parseCloseDate("signing 20 December", NOW)).toBe("2026-12-20");
    expect(parseCloseDate("signing 1 December", NOW)).toBe("2027-12-01");
  });
  it("reads the end of a month and relative times", () => {
    expect(parseCloseDate("closing end of March", NOW)).toBe("2027-03-31");
    expect(parseCloseDate("end of February 2028", NOW)).toBe("2028-02-29");
    expect(parseCloseDate("in 3 months", NOW)).toBe("2027-03-03");
    expect(parseCloseDate("in 2 weeks", NOW)).toBe("2026-12-17");
    expect(parseCloseDate("next month", NOW)).toBe("2027-01-31");
  });
  it("is null without a date, or for an impossible one", () => {
    expect(parseCloseDate("soon", NOW)).toBeNull();
    expect(parseCloseDate("31 February 2027", NOW)).toBeNull();
  });
});

describe("typicalCycleDays and defaultCloseDate", () => {
  const won = (days: number) => ({
    createdAt: new Date(NOW.getTime() - days * DAY - 100 * DAY),
    closedAt: new Date(NOW.getTime() - 100 * DAY),
  });
  it("takes the median of at least three won deals, clamped to 14 to 365 days", () => {
    expect(typicalCycleDays([won(30), won(60), won(200)])).toBe(60);
    expect(typicalCycleDays([won(30), won(60), won(90), won(120)])).toBe(75);
    expect(typicalCycleDays([won(1), won(2), won(3)])).toBe(14);
    expect(typicalCycleDays([won(500), won(600), won(700)])).toBe(365);
  });
  it("is null with fewer than three", () => {
    expect(typicalCycleDays([won(30), won(60)])).toBeNull();
  });
  it("adds the cycle to today, or 90 days without one", () => {
    expect(defaultCloseDate(NOW, 60)).toEqual({
      date: "2027-02-01",
      reason: "Today plus your typical 60-day win.",
    });
    expect(defaultCloseDate(NOW, null)).toEqual({
      date: "2027-03-03",
      reason: "Today plus 90 days. It learns from your won deals.",
    });
  });
});

describe("amountRange", () => {
  it("gives the middle half and the median, in kwacha, of at least three values", () => {
    expect(amountRange([10_000_00, 20_000_00, 30_000_00, 40_000_00, 1_000_000_00])).toEqual({
      low: 20_000,
      typical: 30_000,
      high: 40_000,
      count: 5,
    });
  });
  it("is null with fewer than three", () => {
    expect(amountRange([100, 200])).toBeNull();
  });
});

describe("matching", () => {
  const accounts = [
    { id: "a1", name: "Kafue Mining Ltd" },
    { id: "a2", name: "Kafue" },
    { id: "a3", name: "Copperbelt Water" },
  ];
  it("picks the account whose name is in the text, the longest first", () => {
    expect(matchOption("New deal with Kafue Mining for cloud", accounts)).toBe("a1");
    expect(matchOption("copperbelt water wants SOC", accounts)).toBe("a3");
    expect(matchOption("nothing here", accounts)).toBeNull();
  });
  it("does not match inside another word", () => {
    expect(matchOption("Kafuebridge Farms", [{ id: "a2", name: "Kafue" }])).toBeNull();
  });
  const catalogue = [
    { code: "CLOUD", name: "Cloud Hosting" },
    { code: "SOC", name: "Managed Security (SOC)" },
    { code: "FIBRE", name: "Dedicated Fibre" },
  ];
  it("finds products by code or name", () => {
    expect(matchProducts("cloud hosting and a SOC", catalogue)).toEqual(["CLOUD", "SOC"]);
    expect(matchProducts("dedicated fibre link", catalogue)).toEqual(["FIBRE"]);
    expect(matchProducts("nothing", catalogue)).toEqual([]);
  });
});

describe("dealDuplicate", () => {
  const open = [{ id: "d1", name: "Kafue Mining - Cloud Hosting", stage: "Negotiate" }];
  it("finds an open deal with the same name, ignoring case and punctuation", () => {
    expect(dealDuplicate("kafue mining cloud hosting", open)).toEqual(open[0]);
    expect(dealDuplicate("Kafue Mining SOC", open)).toBeNull();
    expect(dealDuplicate("  ", open)).toBeNull();
  });
});

describe("rulesFill", () => {
  const ctx = {
    now: NOW,
    accounts: [{ id: "a1", name: "Kafue Mining" }],
    catalogue: [{ code: "CLOUD", name: "Cloud Hosting" }],
  };
  it("fills a deal from a line of notes", () => {
    expect(
      rulesFill("deal", "Kafue Mining want Cloud Hosting, about K250k, closing end of March", ctx),
    ).toEqual({
      accountId: "a1",
      amount: "250000",
      closeDate: "2027-03-31",
      productCodes: "CLOUD",
      name: "Kafue Mining - Cloud Hosting",
    });
  });
  it("leaves out what it cannot find", () => {
    expect(rulesFill("deal", "call them back", ctx)).toEqual({});
  });

  it("reads a deal said loosely: its subject, about an amount, by a month", () => {
    expect(rulesFill("deal", "40 fibre links, about 2.1m, by June", ctx)).toMatchObject({
      name: "40 fibre links",
      amount: "2100000",
    });
    expect(rulesFill("deal", "40 fibre links, about 2.1m, by June", ctx).closeDate).toMatch(
      /-06-30$/,
    );
  });
  it("fills a lead from a signature block", () => {
    const sig = [
      "Mwila Banda",
      "Head of IT",
      "Copperbelt Water and Sewerage Ltd",
      "mwila.banda@cbws.co.zm",
      "+260 977 123 456",
    ].join("\n");
    expect(rulesFill("lead", sig, ctx)).toEqual({
      contactName: "Mwila Banda",
      company: "Copperbelt Water and Sewerage Ltd",
      email: "mwila.banda@cbws.co.zm",
      phone: "+260 977 123 456",
    });
  });
  it("reads labelled lines", () => {
    expect(rulesFill("lead", "Name: Chanda Phiri\nCompany: Lusaka Logistics", ctx)).toEqual({
      contactName: "Chanda Phiri",
      company: "Lusaka Logistics",
    });
  });
});

describe("mergeFill", () => {
  it("lets Brutus's values win, keeps rules for the rest, and drops blanks", () => {
    expect(
      mergeFill({ amount: "250000", name: "A" }, { name: "Kafue cloud deal", closeDate: "" }),
    ).toEqual({ amount: "250000", name: "Kafue cloud deal" });
  });
});

describe("dealChecks", () => {
  const hints: DealHints = {
    closeDate: "2027-03-03",
    closeDateReason: "",
    amount: { low: 100_000, typical: 200_000, high: 300_000, count: 4 },
    products: [],
    openDeals: [{ id: "d1", name: "Kafue cloud", stage: "Negotiate" }],
    contactCount: 0,
  };
  const good = {
    accountId: "a1",
    name: "New fibre",
    amount: "200000",
    closeDate: "2027-02-01",
    productCodes: "FIBRE",
  };
  it("says nothing about a sound deal on an account with contacts", () => {
    expect(dealChecks(good, { ...hints, contactCount: 2 }, NOW)).toEqual([]);
  });
  it("notes each problem once, in a fixed order", () => {
    const out = dealChecks(
      {
        ...good,
        name: "Kafue Cloud",
        amount: "1000000",
        closeDate: "2026-11-01",
        productCodes: "",
      },
      hints,
      NOW,
    );
    expect(out.map((c) => c.key)).toEqual([
      "duplicate",
      "close-past",
      "amount-high",
      "no-product",
      "no-contacts",
    ]);
    expect(out[0]).toEqual({
      key: "duplicate",
      text: 'This account already has an open deal "Kafue cloud" (Negotiate).',
      href: "/pipeline?open=d1",
    });
  });
  it("notes a far close date and a low amount", () => {
    const out = dealChecks({ ...good, amount: "50000", closeDate: "2028-08-01" }, hints, NOW);
    expect(out.map((c) => c.key)).toEqual(["close-far", "amount-low", "no-contacts"]);
  });
  it("skips checks for fields not filled yet, and without hints", () => {
    expect(dealChecks({}, null, NOW)).toEqual([]);
  });
});

describe("leadChecks", () => {
  it("asks for a way to reach the lead and notes duplicates", () => {
    expect(leadChecks({ company: "X", contactName: "Y" }, []).map((c) => c.key)).toEqual([
      "unreachable",
    ]);
    expect(
      leadChecks({ company: "X", contactName: "Y", email: "y@x.zm" }, [
        { id: "l1", label: "X Ltd", detail: "Lead, Qualified", href: "/leads?open=l1" },
      ]),
    ).toEqual([
      {
        key: "duplicate",
        text: "X Ltd is already here (Lead, Qualified).",
        href: "/leads?open=l1",
      },
    ]);
    expect(leadChecks({}, [])).toEqual([]);
  });
});

describe("encodeFill and decodeFill", () => {
  it("round-trips the form's own fields only", () => {
    const token = encodeFill({ name: "Kafue cloud", amount: "250000" });
    expect(decodeFill("deal", token)).toEqual({ name: "Kafue cloud", amount: "250000" });
  });
  it("drops other fields, non-text values and overlong text, and refuses junk", () => {
    const token = Buffer.from(
      JSON.stringify({ name: "A", ownerId: "u9", amount: 5, notes: "x".repeat(5000) }),
    ).toString("base64url");
    expect(decodeFill("deal", token)).toEqual({ name: "A" });
    expect(decodeFill("lead", token)).toEqual({});
    expect(decodeFill("deal", "%%%")).toEqual({});
    expect(decodeFill("deal", undefined)).toEqual({});
    expect(decodeFill("deal", Buffer.from("[1]").toString("base64url"))).toEqual({});
  });
});

describe("formHrefFor", () => {
  it("opens the deal form with a proposed deal's values", () => {
    const href = formHrefFor("create_deal", {
      accountId: "a1",
      name: "Kafue cloud",
      amount: 250000,
      closeDate: "2027-03-31",
      products: ["CLOUD", "SOC"],
      stage: "QUALIFY",
    });
    expect(href).toMatch(/^\/pipeline\?open=new&fill=/);
    expect(decodeFill("deal", href!.split("fill=")[1])).toEqual({
      accountId: "a1",
      name: "Kafue cloud",
      amount: "250000",
      closeDate: "2027-03-31",
      productCodes: "CLOUD, SOC",
    });
  });
  it("opens the lead form for a proposed lead, and nothing for other tools", () => {
    const href = formHrefFor("create_lead", { company: "X", contactName: "Y", notes: { a: 1 } });
    expect(href).toMatch(/^\/leads\?open=new&fill=/);
    expect(decodeFill("lead", href!.split("fill=")[1])).toEqual({ company: "X", contactName: "Y" });
    expect(formHrefFor("move_deal", { dealId: "d1" })).toBeNull();
  });
});
