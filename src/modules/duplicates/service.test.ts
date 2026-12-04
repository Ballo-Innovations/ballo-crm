import { describe, expect, it } from "vitest";

import {
  MATCH_RULES,
  domainOf,
  findPairs,
  matchesFor,
  normaliseCompany,
  normaliseEmail,
  normalisePhoneKey,
  scoreOf,
} from "./service";
import type { DupRecord } from "./types";

// E18-04: the matching rules are pure functions in a table.
let n = 0;
const rec = (o: Partial<DupRecord>): DupRecord => ({
  id: `r${++n}`,
  title: o.name ?? "x",
  subtitle: "",
  createdAt: new Date(2031, 0, n),
  fields: {},
  ...o,
});

describe("normalising", () => {
  it("emails ignore case and spaces; nonsense is no email", () => {
    expect(normaliseEmail("  Mwila@Kafue.CO.ZM ")).toBe("mwila@kafue.co.zm");
    expect(normaliseEmail("not an email")).toBeNull();
    expect(normaliseEmail(null)).toBeNull();
  });

  it("phones match in any local or international form", () => {
    const want = "+260971234567";
    for (const p of ["0971 234 567", "+260 97 123 4567", "260971234567", "97-123-4567"]) {
      expect(normalisePhoneKey(p)).toBe(want);
    }
    expect(normalisePhoneKey("12")).toBeNull();
  });

  it("company names drop legal suffixes, punctuation and case", () => {
    expect(normaliseCompany("Kafue Foods Ltd.")).toBe("kafue foods");
    expect(normaliseCompany("KAFUE FOODS LIMITED")).toBe("kafue foods");
    expect(normaliseCompany("The Kafue-Foods Co")).toBe("kafue foods");
    expect(normaliseCompany("Chisamba & Sons PLC")).toBe("chisamba and sons");
    expect(normaliseCompany("Ltd")).toBeNull();
  });

  it("domains come from the website, or the email when it is not free mail", () => {
    expect(domainOf("https://www.kafue.co.zm/about")).toBe("kafue.co.zm");
    expect(domainOf("kafue.co.zm")).toBe("kafue.co.zm");
    expect(domainOf(null, "mwila@kafue.co.zm")).toBe("kafue.co.zm");
    expect(domainOf(null, "mwila@gmail.com")).toBeNull();
    expect(domainOf("localhost")).toBeNull();
  });
});

describe("rules and pairs", () => {
  it("each rule applies to its record types and the score adds up to at most 100", () => {
    expect(MATCH_RULES.map((r) => r.key)).toEqual(["EMAIL", "PHONE", "NAME", "DOMAIN"]);
    expect(scoreOf(["EMAIL"])).toBe(70);
    expect(scoreOf(["EMAIL", "PHONE", "NAME"])).toBe(100);
  });

  it("pairs records sharing a rule, older first, best match first", () => {
    const a = rec({ name: "Kafue Foods Ltd", email: "a@kafue.co.zm" });
    const b = rec({ name: "KAFUE FOODS", email: "b@kafue.co.zm", phone: "0971234567" });
    const c = rec({ name: "Chisamba Mills", phone: "+260 97 123 4567" });
    const d = rec({ name: "Lone Ranch" });
    const pairs = findPairs("LEAD", [d, c, b, a]);
    expect(pairs.map((p) => [p.a.id, p.b.id, p.rules.sort()])).toEqual([
      [a.id, b.id, ["DOMAIN", "NAME"]],
      [b.id, c.id, ["PHONE"]],
    ]);
    expect(pairs[0]!.score).toBe(100);
  });

  it("contacts are not matched by company name, accounts not by phone", () => {
    const x = rec({ name: "Same", phone: "0971234567" });
    const y = rec({ name: "Same", phone: "0971234567" });
    expect(findPairs("CONTACT", [x, y])[0]!.rules).toEqual(["PHONE"]);
    expect(findPairs("ACCOUNT", [x, y])[0]!.rules).toEqual(["NAME"]);
  });

  it("matchesFor finds what a new record would duplicate", () => {
    const existing = [rec({ name: "Kafue Foods", email: "m@kafue.co.zm" }), rec({ name: "Other" })];
    const found = matchesFor("LEAD", rec({ id: "new", name: "kafue foods limited" }), existing);
    expect(found).toHaveLength(1);
    expect(found[0]!.rules).toEqual(["NAME"]);
  });
});
