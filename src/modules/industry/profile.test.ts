import { describe, expect, it } from "vitest";

import { B2B_NOUNS } from "./packs";
import {
  overridesFromVocabulary,
  packFor,
  resolveVocabulary,
  vocabularyPromptLine,
  word,
} from "./service";
import { acceptProfile, templateProfile } from "./profile";

// E20-11, E20-12: any establishment, not only the packs; Brutus drafts the profile and every
// word it proposes passes the same rules as an admin's own.

describe("custom establishments (E20-11)", () => {
  it("has a custom pack with neutral words and nothing switched off", () => {
    const custom = packFor("custom");
    expect(custom.key).toBe("custom");
    expect(custom.disabledFeatures).toEqual([]);
    const v = resolveVocabulary("custom");
    expect(v.nouns.account.one).toBe("Organisation");
    expect(v.nouns.lead.one).toBe("Enquiry");
  });

  it("names the establishment by its own kind, defaulting to the pack's name", () => {
    expect(resolveVocabulary("church").kind).toBe("Church or faith community");
    const v = resolveVocabulary("custom", { kind: "Football club" });
    expect(v.kind).toBe("Football club");
    expect(vocabularyPromptLine(v)).toContain("football club");
  });

  it("has a sector word, unchanged for B2B", () => {
    expect(B2B_NOUNS.sector).toEqual({ one: "Sector", many: "Sectors" });
    expect(word(resolveVocabulary("church"), "sector")).toBe("Group");
    expect(
      word(resolveVocabulary("custom", { nouns: { sector: { one: "Age group" } } }), "sector"),
    ).toBe("Age group");
  });
});

describe("acceptProfile (E20-12)", () => {
  it("keeps good words, the kind and known features, on the named base", () => {
    const p = acceptProfile(
      {
        base: "custom",
        kind: "Football club",
        nouns: {
          account: { one: "Family", many: "Families" },
          lead: { one: "Trialist", many: "Trialists" },
          deal: { one: "Registration", many: "Registrations" },
        },
        labels: { tier: { TIER1: "Academy" } },
        off: ["contracts", "competitors", "teleport"],
      },
      "We are a youth football club",
    );
    expect(p.pack).toBe("custom");
    expect(p.vocabulary.kind).toBe("Football club");
    expect(p.vocabulary.nouns?.lead).toEqual({ one: "Trialist", many: "Trialists" });
    expect(p.vocabulary.labels?.tier?.TIER1).toBe("Academy");
    expect(p.disabledFeatures).toEqual(["contracts", "competitors"]);
  });

  it("drops each word that breaks the rules and keeps the rest", () => {
    const p = acceptProfile(
      {
        base: "custom",
        nouns: {
          account: { one: "<b>Club</b>", many: "Clubs" },
          lead: { one: "x".repeat(60), many: "Trialists" },
          nonsense: { one: "Thing", many: "Things" },
        },
        labels: { tier: { NOT_A_TIER: "Gold" }, lifecycle: { ACTIVE: "Member" } },
      },
      "a club",
    );
    expect(p.vocabulary.nouns?.account).toEqual({ many: "Clubs" });
    expect(p.vocabulary.nouns?.lead).toEqual({ many: "Trialists" });
    expect(p.vocabulary.labels?.tier).toBeUndefined();
    expect(p.vocabulary.labels?.lifecycle?.ACTIVE).toBe("Member");
    expect(JSON.stringify(p)).not.toContain("nonsense");
  });

  it("falls back to the matched pack when the base is unknown or the profile is missing", () => {
    expect(acceptProfile({ base: "pirates" }, "Our church welcomes visitors").pack).toBe("church");
    expect(acceptProfile(undefined, "Our church welcomes visitors")).toEqual(
      templateProfile("Our church welcomes visitors"),
    );
    expect(acceptProfile("nonsense", "software for banks").pack).toBe("b2b");
  });

  it("gives the template profile the matched pack's switched-off features", () => {
    const t = templateProfile("We run a primary school with pupils and parents");
    expect(t.pack).toBe("school");
    expect(t.disabledFeatures).toEqual([...packFor("school").disabledFeatures]);
    expect(t.vocabulary).toEqual({});
  });
});

describe("overridesFromVocabulary (E20-13)", () => {
  it("stores only what differs from the pack, kind included, and round-trips", () => {
    const v = resolveVocabulary("custom", {
      kind: "Football club",
      nouns: { lead: { one: "Trialist" } },
    });
    const o = overridesFromVocabulary("custom", v);
    expect(o).toEqual({ kind: "Football club", nouns: { lead: { one: "Trialist" } } });
    expect(resolveVocabulary("custom", o)).toEqual(v);
    expect(overridesFromVocabulary("church", resolveVocabulary("church"))).toEqual({});
  });
});

describe("who an organisation serves (E21-01)", () => {
  it("keeps Brutus's answer when it is known, else what the pack suggests", () => {
    expect(acceptProfile({ base: "custom", serves: "PEOPLE" }, "a club").serves).toBe("PEOPLE");
    expect(acceptProfile({ base: "custom", serves: "ALIENS" }, "a club").serves).toBe("BOTH");
    expect(acceptProfile({ base: "clinic" }, "a clinic").serves).toBe("PEOPLE");
    expect(templateProfile("software for banks").serves).toBe("ORGANISATIONS");
  });
});

describe("what a deal counts (E21-02)", () => {
  it("keeps Brutus's count unit when the words pass, else money", () => {
    expect(
      acceptProfile({ base: "custom", goalUnit: { one: "Member", many: "Members" } }, "a club")
        .goalUnit,
    ).toEqual({ one: "Member", many: "Members" });
    expect(
      acceptProfile({ base: "custom", goalUnit: { one: "<b>" } }, "a club").goalUnit,
    ).toBeNull();
    expect(acceptProfile({ base: "custom", goalUnit: null }, "a club").goalUnit).toBeNull();
    expect(templateProfile("software for banks").goalUnit).toBeNull();
  });
});
