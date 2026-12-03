import { describe, expect, it } from "vitest";

import {
  acceptLeadProfile,
  draftLeadProfile,
  formToInput,
  listFromText,
  listToText,
  profileFieldErrors,
  profileReady,
  profileToForm,
  resolveSectors,
  sameProfile,
  templateLeadProfile,
  unknownProducts,
} from "./service";
import { MAX_ITEM_CHARS, MAX_ITEMS, TEXT_LISTS, tidyList, type LeadProfileData } from "./types";

// E13-45: the template, acceptLeadProfile and profileReady are pure (ticket: "acceptLeadProfile
// and the template are pure and unit-tested").

const template = templateLeadProfile(["fib", "COLO", "FIB"]);
const filled = (change: Partial<LeadProfileData> = {}): Record<string, unknown> => ({
  ...template,
  sectors: ["BANKING", "MINING"],
  towns: ["Lusaka", "Kitwe"],
  searchPhrases: ["dedicated fibre internet"],
  ...change,
});

describe("templateLeadProfile", () => {
  it("names the organisation's own catalogue, Zambia and nothing else", () => {
    expect(template.products).toEqual(["FIB", "COLO"]);
    expect(template.countries).toEqual(["Zambia"]);
    for (const key of [...TEXT_LISTS.filter((k) => k !== "countries")] as const) {
      expect(template[key]).toEqual([]);
    }
    expect(template.sectors).toEqual([]);
    expect(template.sizeBands).toEqual([]);
    expect(template.excludedSectors).toEqual([]);
  });

  it("is empty of products for an organisation with no catalogue, and is not ready", () => {
    expect(templateLeadProfile([]).products).toEqual([]);
    expect(profileReady(templateLeadProfile([]))).toBe(false);
  });

  it("passes the schema a person's entries must pass", () => {
    expect(acceptLeadProfile(template)).toEqual({ ok: true, profile: template });
  });
});

describe("acceptLeadProfile", () => {
  it("accepts a filled profile and tidies its lists", () => {
    const out = acceptLeadProfile(
      filled({ towns: ["  Lusaka ", "lusaka", "", "Kitwe   Central"], products: ["fib"] }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.profile.towns).toEqual(["Lusaka", "Kitwe Central"]);
    expect(out.profile.products).toEqual(["FIB"]);
  });

  it("orders size bands and drops repeated sectors", () => {
    const out = acceptLeadProfile(
      filled({ sizeBands: ["1000+", "1-49", "1000+"], sectors: ["MINING", "MINING"] }),
    );
    expect(out.ok && out.profile.sizeBands).toEqual(["1-49", "1000+"]);
    expect(out.ok && out.profile.sectors).toEqual(["MINING"]);
  });

  it("refuses a malformed sector, an unknown size band or product code, on that field", () => {
    // Whether the organisation has the sector is the save's check (resolveSectors).
    const sector = acceptLeadProfile(filled({ sectors: ["S".repeat(41)] }));
    expect(sector).toMatchObject({ ok: false, fields: { sectors: "Pick sectors from the list." } });
    const band = acceptLeadProfile(filled({ sizeBands: ["huge" as "1-49"] }));
    expect(band).toMatchObject({ ok: false, fields: { sizeBands: expect.any(String) } });
    const code = acceptLeadProfile(filled({ products: ["not a code!"] }));
    expect(code).toMatchObject({
      ok: false,
      fields: { products: "Pick products from your catalogue." },
    });
  });

  it("refuses an entry that is too long, with the list's own noun", () => {
    const out = acceptLeadProfile(filled({ towns: ["x".repeat(MAX_ITEM_CHARS + 1)] }));
    expect(out).toMatchObject({
      ok: false,
      fields: { towns: `Keep each town under ${MAX_ITEM_CHARS} characters.` },
    });
  });

  it("refuses markup in an entry", () => {
    const out = acceptLeadProfile(filled({ keywords: ["<script>"] }));
    expect(out).toMatchObject({ ok: false, fields: { keywords: expect.stringContaining("<") } });
  });

  it("refuses more than the most entries a list may hold", () => {
    const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => `Town ${i}`);
    expect(acceptLeadProfile(filled({ towns: many }))).toMatchObject({
      ok: false,
      fields: { towns: `Add up to ${MAX_ITEMS} of these.` },
    });
  });

  it("refuses a sector that is both sold to and excluded", () => {
    expect(acceptLeadProfile(filled({ excludedSectors: ["BANKING"] }))).toMatchObject({
      ok: false,
      fields: { excludedSectors: expect.stringContaining("cannot be both") },
    });
  });

  it("refuses something that is not a profile at all", () => {
    expect(acceptLeadProfile(null)).toMatchObject({
      ok: false,
      fields: { _form: expect.any(String) },
    });
    expect(acceptLeadProfile({ ...template, towns: "Lusaka" })).toMatchObject({
      ok: false,
      fields: { towns: expect.any(String) },
    });
    expect(acceptLeadProfile({ ...template, towns: [3] })).toMatchObject({ ok: false });
  });
});

describe("profileReady", () => {
  it("needs sectors or search phrases", () => {
    expect(profileReady({ sectors: [], searchPhrases: [] })).toBe(false);
    expect(profileReady({ sectors: ["MINING"], searchPhrases: [] })).toBe(true);
    expect(profileReady({ sectors: [], searchPhrases: ["fibre"] })).toBe(true);
  });
});

describe("draftLeadProfile", () => {
  it("lays what Brutus found over the template and keeps the rest", () => {
    const out = draftLeadProfile(
      template,
      { sectors: ["BANKING", "Mining", "FARMING"], towns: ["Lusaka", "Ndola"], keywords: [] },
      [
        { key: "BANKING", name: "Banking" },
        { key: "MINING", name: "Mining" },
      ],
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.profile).toMatchObject({
      products: ["FIB", "COLO"],
      countries: ["Zambia"],
      sectors: ["BANKING", "MINING"],
      towns: ["Lusaka", "Ndola"],
      keywords: [],
    });
  });

  it("keeps the template's sectors when Brutus found none of the organisation's", () => {
    const out = draftLeadProfile(template, { sectors: ["FARMING"] });
    expect(out.ok && out.profile.sectors).toEqual([]);
  });

  it("refuses a draft that breaks a rule a person is held to", () => {
    const out = draftLeadProfile(template, { towns: ["y".repeat(MAX_ITEM_CHARS + 5)] });
    expect(out.ok).toBe(false);
  });
});

describe("helpers", () => {
  it("finds product codes the catalogue does not hold, in any case", () => {
    expect(unknownProducts(["FIB", "MAIZE"], ["fib", "COLO"])).toEqual(["MAIZE"]);
    expect(unknownProducts([], [])).toEqual([]);
  });

  it("reads a list one entry per line and writes it back", () => {
    expect(listFromText("Lusaka\r\nKitwe\n")).toEqual(["Lusaka", "Kitwe", ""]);
    expect(listToText(["Lusaka", "Kitwe"])).toBe("Lusaka\nKitwe");
    expect(tidyList(listFromText(" a \n\nA\nb"))).toEqual(["a", "b"]);
  });

  it("tells an edited profile from the same one", () => {
    expect(sameProfile(template, { ...template })).toBe(true);
    expect(sameProfile(template, { ...template, towns: ["Lusaka"] })).toBe(false);
  });
});

describe("the editor's form", () => {
  it("round-trips a profile through the form and back through the schema", () => {
    const saved = { ...template, towns: ["Lusaka", "Kitwe"], sectors: ["MINING"] };
    const form = profileToForm(saved);
    expect(form.text.towns).toBe("Lusaka\nKitwe");
    expect(form.sectors).toEqual(["MINING"]);
    expect(acceptLeadProfile(formToInput(form))).toEqual({ ok: true, profile: saved });
  });

  it("maps a refusal's dotted keys to the profile field, with or without a prefix", () => {
    expect(profileFieldErrors({ "towns.3": "Too long", towns: "Second", sectors: "Pick" })).toEqual(
      {
        towns: "Too long",
        sectors: "Pick",
      },
    );
    expect(
      profileFieldErrors(
        { "leadProfile.profile.keywords.0": "Bad", "stages.QUALIFY.name": "Name it" },
        "leadProfile.profile.",
      ),
    ).toEqual({ keywords: "Bad" });
    expect(profileFieldErrors(undefined)).toEqual({});
  });
});

describe("resolveSectors", () => {
  const options = [
    { key: "BANKING", name: "Banking" },
    { key: "EDUCATION_HEALTH", name: "Education & health" },
  ];
  it("matches by key or by name in any case, once each, and names the rest", () => {
    expect(
      resolveSectors(["BANKING", "education & HEALTH", "banking", "Farming"], options),
    ).toEqual({ keys: ["BANKING", "EDUCATION_HEALTH"], unknown: ["Farming"] });
  });
});
