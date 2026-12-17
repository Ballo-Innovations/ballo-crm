import { describe, expect, it } from "vitest";

import { LIFECYCLE_LABEL, TIER_LABEL } from "@/modules/accounts/types";
import { ENGAGEMENT_TYPE_LABEL } from "@/modules/engagement/types";
import { COMMITTEE_ROLE_LABEL, stageSettingsSchema } from "@/modules/pipeline/types";
import { proposedSectorsSchema } from "@/modules/sectors/types";

import { B2B_NOUNS, PACKS } from "./packs";
import {
  cleanFeatures,
  DEFAULT_VOCABULARY,
  featureForPath,
  matchPack,
  packFor,
  packStages,
  parseOverrides,
  pathEnabled,
  resolveVocabulary,
  vocabularyPromptLine,
  withArticle,
  word,
} from "./service";
import { FEATURE_KEYS, NOUN_KEYS, industrySettingsSchema } from "./types";

describe("resolveVocabulary (E20-02)", () => {
  it("gives a B2B organisation exactly the words the app always had", () => {
    const v = resolveVocabulary("b2b");
    expect(v.nouns).toEqual(B2B_NOUNS);
    expect(v.labels.tier).toEqual(TIER_LABEL);
    expect(v.labels.lifecycle).toEqual(LIFECYCLE_LABEL);
    expect(v.labels.committeeRole).toEqual(COMMITTEE_ROLE_LABEL);
    expect(v.labels.engagementType).toEqual(ENGAGEMENT_TYPE_LABEL);
  });

  it("falls back to B2B for an unknown or missing pack", () => {
    expect(resolveVocabulary("nope")).toEqual(DEFAULT_VOCABULARY);
    expect(resolveVocabulary(null)).toEqual(DEFAULT_VOCABULARY);
  });

  it("uses the pack's words, and B2B words for anything the pack leaves out", () => {
    const v = resolveVocabulary("church");
    expect(v.nouns.account).toEqual({ one: "Household", many: "Households" });
    expect(v.nouns.lead.one).toBe("Visitor");
    expect(v.labels.engagementType.DC_TOUR).toBe("Church visit");
    expect(v.labels.engagementType.CALL).toBe(ENGAGEMENT_TYPE_LABEL.CALL);
    expect(v.labels.committeeRole.INFLUENCER).toBe(COMMITTEE_ROLE_LABEL.INFLUENCER);
  });

  it("puts the organisation's own changes on top of the pack, one form at a time", () => {
    const v = resolveVocabulary("church", {
      nouns: { account: { one: "Family" } },
      labels: { tier: { TIER1: "Leaders" } },
    });
    expect(v.nouns.account).toEqual({ one: "Family", many: "Households" });
    expect(v.labels.tier.TIER1).toBe("Leaders");
    expect(v.labels.tier.TIER2).toBe("Regular");
  });

  it("gives every noun and every list value a word in every pack", () => {
    for (const pack of PACKS) {
      const v = resolveVocabulary(pack.key);
      for (const k of NOUN_KEYS) {
        expect(v.nouns[k].one.length).toBeGreaterThan(0);
        expect(v.nouns[k].many.length).toBeGreaterThan(0);
      }
      for (const value of Object.keys(ENGAGEMENT_TYPE_LABEL)) {
        expect(v.labels.engagementType[value as keyof typeof ENGAGEMENT_TYPE_LABEL]).toBeTruthy();
      }
    }
  });
});

describe("parseOverrides", () => {
  it("keeps valid overrides", () => {
    expect(parseOverrides({ nouns: { lead: { one: "Guest" } } })).toEqual({
      nouns: { lead: { one: "Guest" } },
    });
  });
  it("treats a stored value that fails the schema as no overrides", () => {
    expect(parseOverrides({ nouns: { robot: { one: "x" } } })).toEqual({});
    expect(parseOverrides({ nouns: { lead: { one: "<script>" } } })).toEqual({});
    expect(parseOverrides("junk")).toEqual({});
    expect(parseOverrides(null)).toEqual({});
  });
  it("refuses an unknown list value", () => {
    expect(parseOverrides({ labels: { tier: { TIER9: "x" } } })).toEqual({});
  });
});

describe("industrySettingsSchema", () => {
  it("refuses an unknown feature and a repeated one", () => {
    expect(
      industrySettingsSchema.safeParse({ pack: "b2b", disabledFeatures: ["robots"] }).success,
    ).toBe(false);
    expect(
      industrySettingsSchema.safeParse({ pack: "b2b", disabledFeatures: ["quotes", "quotes"] })
        .success,
    ).toBe(false);
  });
  it("refuses a word over 40 characters or an empty one", () => {
    const long = "x".repeat(41);
    expect(
      industrySettingsSchema.safeParse({
        pack: "b2b",
        vocabulary: { nouns: { lead: { one: long } } },
      }).success,
    ).toBe(false);
    expect(
      industrySettingsSchema.safeParse({
        pack: "b2b",
        vocabulary: { nouns: { lead: { one: " " } } },
      }).success,
    ).toBe(false);
  });
});

describe("word", () => {
  const v = resolveVocabulary("church");
  it("gives singular, plural and mid-sentence forms", () => {
    expect(word(v, "lead")).toBe("Visitor");
    expect(word(v, "lead", { plural: true })).toBe("Visitors");
    expect(word(v, "account", { lower: true })).toBe("household");
  });
  it("keeps an acronym's capitals", () => {
    const n = resolveVocabulary("b2b", { nouns: { account: { one: "NGO" } } });
    expect(word(n, "account", { lower: true })).toBe("NGO");
  });
});

describe("feature switches (E20-06)", () => {
  it("maps paths to their feature", () => {
    expect(featureForPath("/contracts")).toBe("contracts");
    expect(featureForPath("/contracts/renewals")).toBe("contracts");
    expect(featureForPath("/quotes/abc")).toBe("quotes");
    expect(featureForPath("/forecast")).toBe("forecast");
    expect(featureForPath("/accounts?tab=abm")).toBe("keyAccounts");
    expect(featureForPath("/accounts")).toBeNull();
    expect(featureForPath("/contractsx")).toBeNull();
    expect(featureForPath("/pipeline")).toBeNull();
    expect(featureForPath("/competitors")).toBe("competitors");
  });
  it("keeps the sales kit open without key accounts (page review, 16 Dec 2026)", () => {
    expect(featureForPath("/playbook")).toBeNull();
    expect(featureForPath("/pipeline/kit")).toBeNull();
    expect(pathEnabled("/playbook", ["keyAccounts"])).toBe(true);
    expect(pathEnabled("/pipeline/kit", ["keyAccounts", "competitors"])).toBe(true);
  });
  it("says whether a path is open", () => {
    expect(pathEnabled("/contracts", ["contracts"])).toBe(false);
    expect(pathEnabled("/contracts", [])).toBe(true);
    expect(pathEnabled("/leads", ["contracts"])).toBe(true);
  });
  it("keeps only known features, once", () => {
    expect(cleanFeatures(["quotes", "robots", "quotes"])).toEqual(["quotes"]);
    expect(cleanFeatures(null)).toEqual([]);
  });
});

describe("matchPack (E20-08)", () => {
  it("suggests the pack the description names", () => {
    expect(matchPack("A Pentecostal church in Lusaka with a youth ministry")).toBe("church");
    expect(matchPack("Private secondary school taking boarding pupils")).toBe("school");
    expect(matchPack("We are a charity raising donor funding for clean water")).toBe("ngo");
    expect(matchPack("Dental clinic for families")).toBe("clinic");
    expect(matchPack("Estate agent selling residential property")).toBe("real-estate");
    expect(matchPack("We sell connectivity and cloud to enterprise customers")).toBe("b2b");
  });
  it("is B2B when nothing matches", () => {
    expect(matchPack("We make things")).toBe("b2b");
  });
});

describe("packs (E20-03)", () => {
  it("has unique keys and a B2B pack", () => {
    expect(new Set(PACKS.map((p) => p.key)).size).toBe(PACKS.length);
    expect(packFor("b2b").key).toBe("b2b");
  });
  it.each(PACKS.map((p) => [p.key, p] as const))("%s has valid stages and sectors", (_k, pack) => {
    expect(stageSettingsSchema.safeParse(packStages(pack)).success).toBe(true);
    expect(proposedSectorsSchema.safeParse([...pack.sectors]).success).toBe(true);
    expect(pack.sectors.length).toBeGreaterThanOrEqual(3);
    expect(pack.sectors.length).toBeLessThanOrEqual(12);
    for (const f of pack.disabledFeatures) expect(FEATURE_KEYS).toContain(f);
  });
});

describe("vocabularyPromptLine (E20-09)", () => {
  it("tells Brutus the organisation's kind and words", () => {
    const line = vocabularyPromptLine(resolveVocabulary("church"));
    expect(line).toContain("church or faith community");
    expect(line).toContain('accounts are called "Households"');
    expect(line).not.toContain("—");
  });
});

describe("withArticle", () => {
  it("picks a or an by the first letter", () => {
    expect(withArticle("enquiry")).toBe("an enquiry");
    expect(withArticle("admission")).toBe("an admission");
    expect(withArticle("household")).toBe("a household");
    expect(withArticle("university")).toBe("a university");
    expect(withArticle("NGO")).toBe("an NGO");
    expect(withArticle("umbrella body")).toBe("an umbrella body");
  });
});
