import { describe, expect, it } from "vitest";

import { formatFor } from "@/lib/format";

import {
  RENEWAL_CONFIDENCE,
  renewalDueIn,
  renewalInsightHref,
  renewalItem,
  renewalRef,
  type RenewalCandidate,
} from "./service";

// E13-17: the due rule and the item a due contract becomes.
const NOW = new Date("2026-12-08T08:00:00.000Z");
const DAY = 86_400_000;
const ends = (days: number) => new Date(NOW.getTime() + days * DAY);

const contract = (over: Partial<RenewalCandidate> = {}): RenewalCandidate => ({
  status: "ACTIVE",
  endDate: ends(45),
  renewalNoticeDays: 90,
  terminatedAt: null,
  renewal: null,
  ...over,
});

describe("renewalDueIn: contracts ending within their renewal notice period", () => {
  it("is due inside 90 days by default, and on the last day", () => {
    expect(renewalDueIn(contract({ endDate: ends(90) }), NOW)).toBe(90);
    expect(renewalDueIn(contract({ endDate: ends(1) }), NOW)).toBe(1);
    expect(renewalDueIn(contract({ endDate: ends(45), renewalNoticeDays: null }), NOW)).toBe(45);
  });

  it("is not due before the notice period starts or once the contract has ended", () => {
    expect(renewalDueIn(contract({ endDate: ends(91) }), NOW)).toBeNull();
    expect(renewalDueIn(contract({ endDate: ends(-1) }), NOW)).toBeNull();
  });

  it("uses the contract's own notice period", () => {
    expect(renewalDueIn(contract({ endDate: ends(100), renewalNoticeDays: 120 }), NOW)).toBe(100);
    expect(renewalDueIn(contract({ endDate: ends(45), renewalNoticeDays: 30 }), NOW)).toBeNull();
  });

  it("counts signed and active contracts only", () => {
    expect(renewalDueIn(contract({ status: "SIGNED" }), NOW)).toBe(45);
    for (const status of ["DRAFT", "SENT", "EXPIRED", "TERMINATED", "VOIDED"] as const) {
      expect(renewalDueIn(contract({ status }), NOW), status).toBeNull();
    }
  });

  it("skips a contract already renewed or terminated", () => {
    expect(renewalDueIn(contract({ renewal: { id: "r1" } }), NOW)).toBeNull();
    expect(renewalDueIn(contract({ terminatedAt: NOW }), NOW)).toBeNull();
  });
});

describe("renewalItem: one RENEWAL item per contract", () => {
  const fmt = formatFor({ currency: "ZMW", timeZone: "Africa/Lusaka" });
  const due = {
    id: "c1",
    title: "Kafue Mills - Master Services Agreement",
    annualValue: 120_000_000,
    endDate: new Date("2027-01-22T00:00:00.000Z"),
    accountId: "a1",
    accountName: "Kafue Mills",
  };

  it("carries the account, the contract, the annual value and the end date as evidence", () => {
    const item = renewalItem(due, 45, fmt);
    expect(item).toMatchObject({
      channel: "SIGNAL",
      sourceKey: "renewals",
      kind: "RENEWAL",
      company: "Kafue Mills",
      accountId: "a1",
      contractId: "c1",
      confidence: RENEWAL_CONFIDENCE,
    });
    expect(item.email).toBeUndefined();
    expect(item.phone).toBeUndefined();
    const [evidence] = item.evidence!;
    expect(evidence!.kind).toBe("CONTRACT");
    expect(evidence!.snippet).toContain(fmt.money(120_000_000));
    expect(evidence!.snippet).toContain(fmt.day(due.endDate));
    expect(item.raw).toMatchObject({ contractId: "c1", annualValue: 120_000_000, daysLeft: 45 });
  });

  it("is NEW, not Suggested: an internal signal at or over the default threshold", () => {
    expect(RENEWAL_CONFIDENCE).toBeGreaterThanOrEqual(70);
  });

  it("links its evidence to the contract's 90/60/30 renewal insight", () => {
    expect(renewalItem(due, 45, fmt).evidence![0]!.url).toBe("/contracts/renewals?open=c1&mark=60");
    expect(renewalInsightHref("c1", 80)).toBe("/contracts/renewals?open=c1&mark=90");
    expect(renewalInsightHref("c1", 12)).toBe("/contracts/renewals?open=c1&mark=30");
    // A notice period over 90 days starts at the 90-day mark's page.
    expect(renewalInsightHref("c1", 110)).toBe("/contracts/renewals?open=c1&mark=90");
  });

  it("says one day, not one days", () => {
    expect(renewalItem(due, 1, fmt).message).toContain("in 1 day.");
  });

  it("gives the same contract term the same reference, so a re-run finds the first lead", () => {
    expect(renewalItem(due, 45, fmt).channelRef).toBe(renewalItem(due, 44, fmt).channelRef);
    expect(renewalRef("c1", due.endDate)).toBe("renewals:c1:2027-01-22");
    expect(renewalRef("c1", new Date("2028-01-22T00:00:00.000Z"))).not.toBe(
      renewalRef("c1", due.endDate),
    );
  });
});
