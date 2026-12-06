import { describe, expect, it } from "vitest";

import { formatFor } from "./format";
import { goalUnitSchema, valueToStored } from "./goal-unit";

// E21-02: goals that are not money. A deal's value is a count in the organisation's own word.

const money = formatFor({ currency: "ZMW", timeZone: "Africa/Lusaka" });
const members = formatFor({
  currency: "ZMW",
  timeZone: "Africa/Lusaka",
  unit: { one: "Member", many: "Members" },
});

describe("value formatting (E21-02)", () => {
  it("is money when the organisation has no unit, so B2B is unchanged", () => {
    expect(money.value(25_000_000)).toBe(money.money(25_000_000));
    expect(money.valueCompact(640_000_000)).toBe(money.moneyCompact(640_000_000));
    expect(money.valueMajor(25_000_050)).toBe(250000.5);
    expect(money.valueLabel).toBe("Annual value (K)");
    expect(money.counts).toBe(false);
  });

  it("is a count in the organisation's word when it has a unit", () => {
    expect(members.counts).toBe(true);
    expect(members.value(1)).toBe("1 member");
    expect(members.value(1200)).toBe("1,200 members");
    expect(members.valueCompact(0)).toBe("0 members");
    expect(members.valueCompact(1_500)).toBe("1.5k members");
    expect(members.valueMajor(12)).toBe(12);
    expect(members.valueLabel).toBe("Members");
  });

  it("leaves money itself alone, for prices and invoices", () => {
    expect(members.money(25_000_000)).toBe(money.money(25_000_000));
  });
});

describe("storing a typed value (E21-02)", () => {
  it("keeps a count whole and converts money to minor units", () => {
    expect(valueToStored(3.6, { currency: "ZMW", unit: { one: "Member", many: "Members" } })).toBe(
      4,
    );
    expect(valueToStored(250000.5, { currency: "ZMW" })).toBe(25_000_050);
  });

  it("accepts a short plain word and refuses markup or a missing plural", () => {
    expect(goalUnitSchema.safeParse({ one: "Enrolment", many: "Enrolments" }).success).toBe(true);
    expect(goalUnitSchema.safeParse({ one: "<b>x</b>", many: "x" }).success).toBe(false);
    expect(goalUnitSchema.safeParse({ one: "Member" }).success).toBe(false);
  });
});
