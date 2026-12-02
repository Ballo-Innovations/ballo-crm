import { describe, expect, it } from "vitest";

import {
  buildErpOrder,
  buildEspfPayload,
  formatCallDuration,
  splitOrderLines,
  summariseLogRow,
} from "./service";

// E9-05, E9-06, E9-07 and the E9-04 tab: the pure parts, from the acceptance criteria.

const catalog = [
  { code: "COLO", name: "Colocation", listPrice: 300_000 },
  { code: "CLOUD", name: "Cloud", listPrice: 100_000 },
];

describe("splitOrderLines (E9-05: the order carries the deal's line items)", () => {
  it("one line per product, split by list price, adding up to the deal amount", () => {
    const lines = splitOrderLines(
      { name: "Deal", amount: 1_000_001, productCodes: ["COLO", "CLOUD"] },
      catalog,
    );
    expect(lines).toEqual([
      { productCode: "COLO", name: "Colocation", quantity: 1, unitPrice: 750_000 },
      { productCode: "CLOUD", name: "Cloud", quantity: 1, unitPrice: 250_001 },
    ]);
    expect(lines.reduce((s, l) => s + l.unitPrice, 0)).toBe(1_000_001);
  });

  it("splits evenly when the products have no price, and keeps unknown codes", () => {
    const lines = splitOrderLines({ name: "D", amount: 100, productCodes: ["X", "Y", "X"] }, []);
    expect(lines.map((l) => [l.productCode, l.name, l.unitPrice])).toEqual([
      ["X", "X", 50],
      ["Y", "Y", 50],
    ]);
  });

  it("a deal without products is one line for the deal", () => {
    expect(splitOrderLines({ name: "Fibre link", amount: 500, productCodes: [] }, catalog)).toEqual(
      [{ productCode: "DEAL", name: "Fibre link", quantity: 1, unitPrice: 500 }],
    );
  });
});

describe("buildErpOrder", () => {
  it("references the deal and the account, with the total of the lines", () => {
    const order = buildErpOrder(
      {
        id: "opp1",
        name: "Deal",
        amount: 400_000,
        productCodes: ["COLO", "CLOUD"],
        account: { id: "acc1", name: "Kafue Mills" },
      },
      catalog,
    );
    expect(order).toMatchObject({
      externalRef: "opp1",
      accountRef: "acc1",
      accountName: "Kafue Mills",
      total: 400_000,
    });
    expect(order.lineItems).toHaveLength(2);
  });
});

describe("formatCallDuration (E9-06: the CALL event shows its duration)", () => {
  it.each([
    [45, "45s"],
    [252, "4m 12s"],
    [3720, "1h 2m"],
    [-3, "0s"],
  ])("%i seconds is %s", (s, text) => {
    expect(formatCallDuration(s)).toBe(text);
  });
});

describe("buildEspfPayload (E9-07: {externalRef, name, sector, services[]})", () => {
  it("sends the account with the codes of its active services, once each", () => {
    expect(
      buildEspfPayload({ id: "acc1", name: "Kafue Mills", sector: "BANKING" }, [
        { productCode: "COLO", active: true },
        { productCode: "CLOUD", active: false },
        { productCode: "BACKUP", active: true },
        { productCode: "COLO", active: true },
      ]),
    ).toEqual({
      externalRef: "acc1",
      name: "Kafue Mills",
      sector: "BANKING",
      services: ["BACKUP", "COLO"],
    });
  });
});

describe("summariseLogRow (E9-04: what each log row shows)", () => {
  const base = { id: "l1", at: new Date(0), direction: "OUT", status: "OK" };

  it("shows the ERP order id the ERP returned", () => {
    const v = summariseLogRow({
      ...base,
      adapter: "ERP",
      payload: {
        op: "pushOrder",
        request: { order: { accountName: "Kafue Mills" } },
        response: { erpOrderId: "ERP-1234" },
      },
    });
    expect(v).toMatchObject({ op: "pushOrder", ref: "ERP-1234", failed: false });
    expect(v.detail).toBe("Order for Kafue Mills");
  });

  it("shows the eSPF id and status", () => {
    const v = summariseLogRow({
      ...base,
      adapter: "ESPF",
      payload: {
        op: "syncAccount",
        request: { account: { name: "Kafue Mills" } },
        response: { espfId: "ESPF-9", status: "ACTIVE" },
      },
    });
    expect(v).toMatchObject({ ref: "ESPF-9", detail: "Kafue Mills · ACTIVE" });
  });

  it("a failed call is marked failed and shows the error", () => {
    const v = summariseLogRow({
      ...base,
      status: "FAILED",
      adapter: "SMS",
      payload: { op: "send", error: { code: "NETWORK", message: "Could not reach the service." } },
    });
    expect(v).toMatchObject({ failed: true, detail: "Could not reach the service.", ref: null });
  });

  it("a call shows its duration", () => {
    const v = summariseLogRow({
      ...base,
      adapter: "TELEPHONY",
      payload: {
        op: "call",
        request: { to: "+260971234567" },
        response: { callId: "C1", durationSeconds: 75 },
      },
    });
    expect(v).toMatchObject({ ref: "C1", detail: "Call to +260971234567 · 1m 15s" });
  });

  it("a delivery receipt shows the message id and the new status", () => {
    const v = summariseLogRow({
      ...base,
      adapter: "SMS",
      direction: "IN",
      payload: { event: { type: "delivery", channel: "sms", messageId: "M1", status: "SENT" } },
    });
    expect(v).toMatchObject({ op: "sms.delivery", ref: "M1", detail: "Delivery receipt · SENT" });
  });

  it("an unknown payload still renders", () => {
    expect(
      summariseLogRow({ ...base, adapter: "SMS", direction: "IN", payload: null }),
    ).toMatchObject({ op: "inbound", ref: null, detail: "OK" });
  });
});
