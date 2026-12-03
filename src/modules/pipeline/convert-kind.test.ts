import { describe, expect, it } from "vitest";

import { accountForConvert } from "./service";

// E13-03: the convert flow (E1-02) turns a RENEWAL, EXPANSION or WINBACK lead into a deal on its
// existing account without asking which; a NEW_BUSINESS lead keeps today's flow.
describe("accountForConvert", () => {
  it("uses the lead's own account for renewal, expansion and win-back", () => {
    for (const kind of ["RENEWAL", "EXPANSION", "WINBACK"] as const) {
      expect(accountForConvert({ kind, accountId: "acc1" })).toBe("acc1");
    }
  });

  it("asks as before for new business, or when the lead has no account", () => {
    expect(accountForConvert({ kind: "NEW_BUSINESS", accountId: "acc1" })).toBeNull();
    expect(accountForConvert({ kind: "RENEWAL", accountId: null })).toBeNull();
  });
});
