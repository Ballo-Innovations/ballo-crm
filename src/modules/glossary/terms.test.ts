import { describe, expect, it } from "vitest";

import { DEFAULT_VOCABULARY, resolveVocabulary } from "@/modules/industry/service";

import { GLOSSARY, inOrganisationWords } from "./terms";

describe("inOrganisationWords (E20-09)", () => {
  it("leaves every definition unchanged for a B2B organisation", () => {
    for (const g of Object.values(GLOSSARY)) {
      expect(inOrganisationWords(g.definition, DEFAULT_VOCABULARY)).toBe(g.definition);
      expect(inOrganisationWords(g.name, DEFAULT_VOCABULARY)).toBe(g.name);
    }
  });

  it("names record types in a church's words, keeping the case of each word", () => {
    const v = resolveVocabulary("church");
    expect(inOrganisationWords(GLOSSARY.tier.name, v)).toBe("Household tier");
    expect(inOrganisationWords("The accounts we target. A deal's value.", v)).toBe(
      "The households we target. A journey's value.",
    );
  });

  it("does not touch words that only contain a record type", () => {
    const v = resolveVocabulary("church");
    expect(inOrganisationWords("accountant and dealer", v)).toBe("accountant and dealer");
  });
});
