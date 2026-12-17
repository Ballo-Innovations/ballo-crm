import { describe, expect, it } from "vitest";

import { renewalsDemoPlan } from "./seed-renewals";

const TODAY = new Date("2026-12-16T00:00:00.000Z");
const DAY = 86_400_000;
const ACCOUNTS = ["Chambeshi Credit Union", "Kafue Millers", "Mansa Grain", "Ndola Hauliers", "Solwezi Drilling"];
const daysLeft = (d: Date) => Math.round((d.getTime() - TODAY.getTime()) / DAY);

describe("the renewals demo (page review)", () => {
  const plan = renewalsDemoPlan(ACCOUNTS, TODAY);

  it("has one contract in each state the page shows, dated from the seed's day", () => {
    expect(
      plan.contracts.map((c) => [daysLeft(c.endDate), c.status, c.renewal?.status ?? null]),
    ).toEqual([
      [-12, "EXPIRED", null],
      [26, "ACTIVE", null],
      [18, "ACTIVE", "DRAFT"],
      [41, "ACTIVE", "PARTIALLY_SIGNED"],
      [77, "ACTIVE", "SIGNED"],
    ]);
  });

  it("runs each contract for a year and starts its renewal the day after it ends", () => {
    const c = plan.contracts[3]!;
    expect(c.startDate.toISOString().slice(0, 10)).toBe("2026-01-27");
    expect(c.endDate.toISOString().slice(0, 10)).toBe("2027-01-26");
    expect(c.renewal?.startDate.toISOString().slice(0, 10)).toBe("2027-01-27");
    expect(c.renewal?.endDate.toISOString().slice(0, 10)).toBe("2028-01-26");
    expect(c.renewal?.title).toBe("Ndola Hauliers - Dedicated internet access - renewal 2027");
  });

  it("leaves one signer to sign on the renewal out for signature, and none on the signed one", () => {
    expect(plan.contracts[3]!.renewal!.signers.map((s) => s.signedDaysAgo)).toEqual([2, null]);
    expect(plan.contracts[4]!.renewal!.signers.every((s) => s.signedDaysAgo !== null)).toBe(true);
  });

  it("opens a high case on the account renewing with nothing started, keyed for re-runs", () => {
    expect(plan.cases.map((k) => [k.account, k.severity, k.ref])).toEqual([
      ["Kafue Millers", "HIGH", "renewals-demo-1"],
      ["Ndola Hauliers", "LOW", "renewals-demo-2"],
      ["Mansa Grain", "MEDIUM", "renewals-demo-3"],
    ]);
    expect(new Set(plan.cases.map((k) => k.ref)).size).toBe(plan.cases.length);
  });

  it("makes fewer contracts, and only their cases, when there are fewer accounts", () => {
    const small = renewalsDemoPlan(ACCOUNTS.slice(0, 2), TODAY);
    expect(small.contracts).toHaveLength(2);
    expect(small.cases.map((k) => k.ref)).toEqual(["renewals-demo-1"]);
  });

  it("emails only reserved example addresses", () => {
    const emails = plan.contracts.flatMap((c) => c.renewal?.signers.map((s) => s.email) ?? []);
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.every((e) => e.endsWith("@example.com"))).toBe(true);
  });
});
