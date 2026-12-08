import { describe, expect, it } from "vitest";

import {
  createLinkSchema,
  expiryFromDay,
  hashLinkToken,
  linkState,
  looksLikeLinkToken,
  newLinkToken,
  partnerCounts,
  referralItem,
  referralSchema,
} from "./service";

// E13-19: the referral link's token, validity and the referral form, from the ticket's criteria.
const NOW = new Date("2026-12-08T10:00:00.000Z");

describe("link tokens", () => {
  it("makes a new random token each time, shaped as ours", () => {
    const a = newLinkToken();
    const b = newLinkToken();
    expect(a).not.toBe(b);
    expect(looksLikeLinkToken(a)).toBe(true);
  });

  it("stores only the sha256 of the token, never the token", () => {
    const token = newLinkToken(() => Buffer.alloc(32, 7));
    const hash = hashLinkToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashLinkToken(token)).toBe(hash);
    expect(hashLinkToken(`${token}x`)).not.toBe(hash);
  });

  it("does not look up strings that are not tokens", () => {
    for (const bad of ["", "bl_", "abc", "bl_short", `xx_${"a".repeat(43)}`, "bl_../../etc"]) {
      expect(looksLikeLinkToken(bad), bad).toBe(false);
    }
  });
});

describe("linkState", () => {
  it("is open while on and before its expiry", () => {
    expect(linkState({ active: true, expiresAt: null }, NOW)).toBe("OPEN");
    expect(linkState({ active: true, expiresAt: new Date(NOW.getTime() + 1) }, NOW)).toBe("OPEN");
  });

  it("is off when turned off, whatever its expiry", () => {
    expect(linkState({ active: false, expiresAt: null }, NOW)).toBe("OFF");
    expect(linkState({ active: false, expiresAt: new Date(0) }, NOW)).toBe("OFF");
  });

  it("is expired from the expiry moment", () => {
    expect(linkState({ active: true, expiresAt: NOW }, NOW)).toBe("EXPIRED");
    expect(linkState({ active: true, expiresAt: new Date(NOW.getTime() - 1) }, NOW)).toBe(
      "EXPIRED",
    );
  });

  it("keeps a link set to expire on a day open all that day", () => {
    const end = expiryFromDay("2026-12-08")!;
    expect(linkState({ active: true, expiresAt: end }, NOW)).toBe("OPEN");
    expect(linkState({ active: true, expiresAt: end }, new Date("2026-12-09T00:00:00.000Z"))).toBe(
      "EXPIRED",
    );
    expect(expiryFromDay(undefined)).toBeNull();
  });
});

describe("createLinkSchema", () => {
  it("takes a label, an optional owner and an optional expiry day", () => {
    const v = createLinkSchema.parse({
      kind: "PARTNER",
      label: " Copperbelt Agents ",
      ownerId: "",
    });
    expect(v).toEqual({ kind: "PARTNER", label: "Copperbelt Agents" });
  });

  it("refuses an empty label, a comma in it and a bad date", () => {
    expect(createLinkSchema.safeParse({ kind: "PARTNER", label: "" }).success).toBe(false);
    expect(createLinkSchema.safeParse({ kind: "PARTNER", label: "A, B" }).success).toBe(false);
    expect(
      createLinkSchema.safeParse({ kind: "PARTNER", label: "A", expiresOn: "31/12/2026" }).success,
    ).toBe(false);
  });
});

describe("referralSchema", () => {
  const base = { company: "Kafue Foods", contactName: "Grace Banda" };

  it("needs an email or a phone", () => {
    const r = referralSchema.safeParse(base);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["email"]);
    expect(referralSchema.safeParse({ ...base, email: "g@kafue.zm" }).success).toBe(true);
    expect(referralSchema.safeParse({ ...base, phone: "+260 97 1234567" }).success).toBe(true);
  });

  it("refuses a bad email, a bad phone and a missing company", () => {
    expect(referralSchema.safeParse({ ...base, email: "nope" }).success).toBe(false);
    expect(referralSchema.safeParse({ ...base, phone: "12" }).success).toBe(false);
    expect(referralSchema.safeParse({ contactName: "G", email: "g@k.zm" }).success).toBe(false);
  });

  it("lets a filled honeypot through so the bot sees the same thanks", () => {
    expect(referralSchema.safeParse({ ...base, website: "spam.example" }).success).toBe(true);
  });
});

describe("referralItem", () => {
  it("is a REFERRAL lead from the referral source, with the partner as campaign", () => {
    const form = referralSchema.parse({
      company: "Kafue Foods",
      contactName: "Grace Banda",
      email: "g@kafue.zm",
      note: "Needs fibre at two sites",
    });
    const item = referralItem(form, { id: "link1", label: "Copperbelt Agents" });
    expect(item).toMatchObject({
      channel: "REFERRAL",
      sourceKey: "referral",
      campaign: "Copperbelt Agents",
      company: "Kafue Foods",
      contactName: "Grace Banda",
      email: "g@kafue.zm",
      phone: null,
    });
    expect(item.message).toContain("Needs fibre at two sites");
    expect(item.message).toContain("Copperbelt Agents");
  });
});

describe("partnerCounts", () => {
  it("counts referrals and conversions per partner", () => {
    const counts = partnerCounts([
      { campaign: "A", status: "NEW" },
      { campaign: "A", status: "CONVERTED" },
      { campaign: "B", status: "SUGGESTED" },
      { campaign: null, status: "CONVERTED" },
    ]);
    expect(counts.get("A")).toEqual({ referrals: 2, conversions: 1 });
    expect(counts.get("B")).toEqual({ referrals: 1, conversions: 0 });
    expect(counts.size).toBe(2);
    expect(partnerCounts([{ campaign: "A", status: "CONVERTED", count: 3 }]).get("A")).toEqual({
      referrals: 3,
      conversions: 3,
    });
  });
});
