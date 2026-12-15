import { describe, expect, it } from "vitest";

import {
  chatMessage,
  chatSkip,
  chatUrlProblem,
  contractInvoice,
  customerFor,
  last4,
  quoteInvoice,
  recordUrl,
  renewalAlertDue,
  secretContext,
} from "./service";

// E18-06: what a chat alert says and what goes to accounting, from the ticket's criteria.

describe("chatMessage: each chosen event, with the record to link back to", () => {
  it("deal won names the deal, the account, the value and the owner", () => {
    const m = chatMessage({
      type: "deal.won",
      dealId: "d1",
      dealName: "Fibre for 12 branches",
      accountName: "Kafue Retail",
      amountText: "K250,000",
      ownerName: "Mutale",
    });
    expect(m.text).toBe(
      "Deal won: Fibre for 12 branches at Kafue Retail, K250,000. Owner: Mutale.",
    );
    expect(m.path).toBe("/pipeline?open=d1");
  });

  it("deal won without an owner leaves the owner out", () => {
    const m = chatMessage({
      type: "deal.won",
      dealId: "d1",
      dealName: "Racks",
      accountName: "Kafue Retail",
      amountText: "K5,000",
      ownerName: null,
    });
    expect(m.text).toBe("Deal won: Racks at Kafue Retail, K5,000.");
  });

  it("a GOLD lead names the company, the person and where it came from", () => {
    expect(
      chatMessage({
        type: "lead.gold",
        leadId: "l1",
        company: "Chisamba Mills",
        contactName: "Mwila",
        source: "web form",
      }),
    ).toEqual({
      text: "Gold lead arrived: Chisamba Mills (Mwila), from web form.",
      path: "/leads?open=l1",
    });
    expect(
      chatMessage({
        type: "lead.gold",
        leadId: "l1",
        company: "Chisamba Mills",
        contactName: null,
        source: null,
      }).text,
    ).toBe("Gold lead arrived: Chisamba Mills.");
  });

  it("an approval request says who asks, for how much and why", () => {
    const m = chatMessage({
      type: "approval.requested",
      dealId: "d2",
      quoteLabel: "Q-0007",
      accountName: "Luapula Foods",
      discountText: "18%",
      requesterName: null,
      reason: "x".repeat(400),
    });
    expect(m.text.startsWith("Approval requested: A rep asks for 18% off quote Q-0007")).toBe(true);
    expect(m.text.length).toBeLessThan(320);
    expect(m.path).toBe("/pipeline?open=d2");
  });

  it("a renewal says when the contract ends and how long is left", () => {
    const base = {
      type: "renewal.due" as const,
      contractId: "c1",
      title: "Managed WAN",
      accountName: "Kafue Retail",
      endsOn: "14 Jan 2027",
    };
    expect(chatMessage({ ...base, daysLeft: 30 })).toEqual({
      text: "Renewal due: Managed WAN for Kafue Retail ends on 14 Jan 2027, 30 days from now.",
      path: "/contracts?open=c1",
    });
    expect(chatMessage({ ...base, daysLeft: 1 }).text).toContain("1 day from now");
  });
});

describe("recordUrl", () => {
  it("joins the app address and the path with one slash", () => {
    expect(recordUrl("https://crm.example/", "/leads?open=1")).toBe(
      "https://crm.example/leads?open=1",
    );
    expect(recordUrl("https://crm.example", "leads")).toBe("https://crm.example/leads");
  });
});

describe("chatSkip: only chosen events post, and only while the connector is on", () => {
  it("off without a connector or when paused", () => {
    expect(chatSkip(null, "deal.won")).toBe("OFF");
    expect(chatSkip({ active: false, events: ["deal.won"] }, "deal.won")).toBe("OFF");
  });
  it("not chosen, or posted", () => {
    expect(chatSkip({ active: true, events: ["lead.gold"] }, "deal.won")).toBe("NOT_CHOSEN");
    expect(chatSkip({ active: true, events: ["deal.won"] }, "deal.won")).toBeNull();
  });
});

describe("renewalAlertDue: once, when a contract comes within 30 days", () => {
  it("posts at the 30 mark the first time", () => {
    expect(renewalAlertDue(30, null)).toBe(true);
    expect(renewalAlertDue(30, 60)).toBe(true);
    expect(renewalAlertDue(30, 90)).toBe(true);
  });
  it("not before 30 days, not twice, not outside the window", () => {
    expect(renewalAlertDue(60, 90)).toBe(false);
    expect(renewalAlertDue(90, null)).toBe(false);
    expect(renewalAlertDue(30, 30)).toBe(false);
    expect(renewalAlertDue(null, null)).toBe(false);
  });
});

describe("chatUrlProblem", () => {
  it("accepts a public https address", () => {
    expect(chatUrlProblem("https://hooks.chat.example/services/T1/B2/abc")).toBeNull();
  });
  it("refuses plain http, a local address, credentials and nonsense", () => {
    expect(chatUrlProblem("http://hooks.chat.example/x")).toMatch(/https/);
    expect(chatUrlProblem("https://localhost/x")).toMatch(/private or local/);
    expect(chatUrlProblem("https://10.0.0.8/x")).toMatch(/private or local/);
    expect(chatUrlProblem("https://me:pw@hooks.chat.example/x")).toMatch(/user name/);
    expect(chatUrlProblem("not an address")).toMatch(/full address/);
  });
});

describe("secrets", () => {
  it("shows only the last four characters, and nothing of a short secret", () => {
    expect(last4("https://hooks.chat.example/abcd1234")).toBe("1234");
    expect(last4("short")).toBeNull();
  });
  it("binds a secret to its organisation and connector", () => {
    expect(secretContext("org_a", "CHAT")).toBe("connector:org_a:CHAT");
    expect(secretContext("org_a", "CHAT")).not.toBe(secretContext("org_b", "CHAT"));
  });
});

describe("accounting mappings", () => {
  it("the customer is the account, with an email when there is one", () => {
    expect(customerFor({ id: "acc1", name: "Kafue Retail" })).toEqual({
      externalRef: "acc1",
      name: "Kafue Retail",
    });
    expect(customerFor({ id: "acc1", name: "Kafue Retail" }, "ap@kafue.example")).toEqual({
      externalRef: "acc1",
      name: "Kafue Retail",
      email: "ap@kafue.example",
    });
  });

  it("a signed contract is one line for its annual value, referenced by the contract", () => {
    expect(
      contractInvoice({ id: "c1", title: "Managed WAN", annualValue: 12_000_00 }, "CUS-1", "ZMW"),
    ).toEqual({
      externalRef: "contract:c1",
      customerRef: "CUS-1",
      title: "Managed WAN",
      currency: "ZMW",
      lines: [{ description: "Managed WAN", quantity: 1, unitPrice: 12_000_00 }],
      total: 12_000_00,
    });
  });

  it("an accepted quote carries each line's total and adds up to the quote", () => {
    const draft = quoteInvoice(
      {
        id: "q1",
        label: "Q-0007 v2",
        total: 31_000_00,
        lines: [
          { description: "Fibre 100 Mbps", quantity: 3, total: 27_000_00 },
          { description: "Router", quantity: 1, total: 4_000_00 },
        ],
      },
      "CUS-1",
      "USD",
    );
    expect(draft).toMatchObject({
      externalRef: "quote:q1",
      customerRef: "CUS-1",
      title: "Quote Q-0007 v2",
      currency: "USD",
      total: 31_000_00,
    });
    expect(draft.lines).toEqual([
      { description: "Fibre 100 Mbps x 3", quantity: 1, unitPrice: 27_000_00 },
      { description: "Router", quantity: 1, unitPrice: 4_000_00 },
    ]);
    expect(draft.lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0)).toBe(draft.total);
  });

  it("lines that do not add up to the quote's total get an adjustment line", () => {
    const draft = quoteInvoice(
      {
        id: "q2",
        label: "Q-0008",
        total: 1_000,
        lines: [{ description: "A", quantity: 1, total: 990 }],
      },
      "CUS-1",
      "ZMW",
    );
    expect(draft.lines.at(-1)).toEqual({ description: "Adjustment", quantity: 1, unitPrice: 10 });
    expect(draft.lines.reduce((s, l) => s + l.unitPrice, 0)).toBe(1_000);
  });
});
