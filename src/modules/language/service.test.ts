import { describe, expect, it } from "vitest";

import { primaryNav } from "@/lib/site";
import { localiseNav } from "@/modules/industry/nav";
import { DEFAULT_VOCABULARY } from "@/modules/industry/service";
import type { Vocabulary } from "@/modules/industry/types";

import { CATALOGUES, catalogueFor, messagesFor } from "./catalogues";
import {
  LONG_DASH,
  catalogueProblems,
  coverage,
  messagesOf,
  offeredLanguages,
  parseLanguage,
  placeholders,
  translate,
  translateNav,
  translatedWord,
  untranslated,
  usableLanguage,
} from "./service";
import { LANGUAGE_CODES, SOURCE_MESSAGES, type Catalogue } from "./types";

// E21-20: each person picks the interface language (English default); the shell, menu, common
// buttons and empty states come from a message catalogue; the organisation's own words stay on
// top; a missing string falls back to English; a translation is a draft until a fluent speaker
// has reviewed it, and a draft is not offered in production.

const draft: Catalogue = {
  code: "bem",
  name: "Bemba",
  nativeName: "Ichibemba",
  htmlLang: "bem",
  reviewed: false,
  messages: { Save: "Sunga", Cancel: "  ", "{count} unread": "{count} ifishilabelengwa" },
};
const reviewed: Catalogue = { ...draft, code: "nya", name: "Nyanja", reviewed: true };

describe("choosing a language", () => {
  it("English is the default for a missing or unknown value", () => {
    expect(parseLanguage(undefined)).toBe("en");
    expect(parseLanguage(null)).toBe("en");
    expect(parseLanguage("fr")).toBe("en");
    expect(parseLanguage(7)).toBe("en");
  });

  it("Bemba, Nyanja and Tonga are languages of the app", () => {
    expect(parseLanguage("bem")).toBe("bem");
    expect(parseLanguage("nya")).toBe("nya");
    expect(parseLanguage("toi")).toBe("toi");
    expect([...LANGUAGE_CODES]).toEqual(["en", "bem", "nya", "toi"]);
  });

  it("offers English and every catalogue outside production, drafts marked as such", () => {
    const offered = offeredLanguages([draft, reviewed], false);
    expect(offered.map((o) => o.code)).toEqual(["en", "bem", "nya"]);
    expect(offered.map((o) => o.reviewed)).toEqual([true, false, true]);
  });

  it("offers only reviewed translations in production", () => {
    expect(offeredLanguages([draft, reviewed], true).map((o) => o.code)).toEqual(["en", "nya"]);
    expect(offeredLanguages([draft], true).map((o) => o.code)).toEqual(["en"]);
  });

  it("a chosen language that is not offered here shows English", () => {
    const prod = offeredLanguages([draft, reviewed], true);
    expect(usableLanguage("bem", prod)).toBe("en");
    expect(usableLanguage("nya", prod)).toBe("nya");
    expect(usableLanguage("en", prod)).toBe("en");
  });
});

describe("looking a message up", () => {
  const messages = messagesOf(draft);

  it("gives the translation", () => {
    expect(translate(messages, "Save")).toBe("Sunga");
  });

  it("falls back to English for a missing or blank translation", () => {
    expect(translate(messages, "Delete")).toBe("Delete");
    expect(translate(messages, "Cancel")).toBe("Cancel");
    expect(translate({}, "Save")).toBe("Save");
    expect(translate({ Save: "" }, "Save")).toBe("Save");
  });

  it("puts values into the markers, in a translation and in the English fallback", () => {
    expect(translate(messages, "{count} unread", { count: 3 })).toBe("3 ifishilabelengwa");
    expect(translate({}, "{count} unread", { count: 3 })).toBe("3 unread");
    expect(translate({}, "{title} views", { count: 3 })).toBe("{title} views");
    expect(placeholders("Search {b}, {a}")).toEqual(["a", "b"]);
  });

  it("English has no catalogue and no messages", () => {
    expect(catalogueFor("en")).toBeUndefined();
    expect(messagesFor("en")).toEqual({});
    expect(messagesOf(undefined)).toEqual({});
  });
});

describe("the organisation's own words stay on top", () => {
  const messages = { Accounts: "Makasitomala", "All accounts": "Makasitomala onse", Team: "Gulu" };
  const standard = localiseNav(primaryNav, DEFAULT_VOCABULARY, []);
  const own: Vocabulary = {
    ...DEFAULT_VOCABULARY,
    nouns: { ...DEFAULT_VOCABULARY.nouns, account: { one: "Member", many: "Members" } },
  };

  it("translates the standard menu and its tabs", () => {
    const nav = translateNav(standard, standard, messages);
    const accounts = nav.find((i) => i.href === "/accounts");
    expect(accounts?.title).toBe("Makasitomala");
    expect(accounts?.tabs?.[0]?.title).toBe("Makasitomala onse");
    const dashboard = nav.find((i) => i.href === "/dashboard");
    expect(dashboard?.tabs?.find((t) => t.href === "/dashboard/team")?.title).toBe("Gulu");
  });

  it("leaves an untranslated title in English", () => {
    const nav = translateNav(standard, standard, messages);
    expect(nav.find((i) => i.href === "/settings")?.title).toBe("Settings");
  });

  it("keeps a title the organisation renamed as written", () => {
    const nav = translateNav(localiseNav(primaryNav, own, []), standard, {
      ...messages,
      Members: "Mamembala",
    });
    const accounts = nav.find((i) => i.href === "/accounts");
    expect(accounts?.title).toBe("Members");
    expect(accounts?.tabs?.[0]?.title).toBe("All members");
  });

  it("keeps an item the standard menu does not have", () => {
    const extra = [...standard, { ...standard[0]!, href: "/records", title: "Dashboard" }];
    expect(translateNav(extra, standard, { Dashboard: "X" }).at(-1)?.title).toBe("Dashboard");
  });

  it("a word inside a sentence follows the same rule", () => {
    const m = { accounts: "makasitomala" };
    const opts = { plural: true, lower: true };
    expect(translatedWord(m, DEFAULT_VOCABULARY, "account", opts)).toBe("makasitomala");
    expect(translatedWord(m, own, "account", opts)).toBe("members");
    expect(translatedWord({}, DEFAULT_VOCABULARY, "account", opts)).toBe("accounts");
    expect(translatedWord({}, DEFAULT_VOCABULARY, "lead")).toBe("Lead");
  });
});

describe("the catalogues", () => {
  it("there is one each for Bemba, Nyanja and Tonga", () => {
    expect(CATALOGUES.map((c) => c.code).sort()).toEqual(["bem", "nya", "toi"]);
  });

  it.each(CATALOGUES.map((c) => [c.name, c] as const))(
    "%s translates only messages of the app and keeps their markers",
    (_name, catalogue) => {
      expect(catalogueProblems(catalogue, SOURCE_MESSAGES)).toEqual([]);
    },
  );

  it.each(CATALOGUES.map((c) => [c.name, c] as const))(
    "%s covers the menu, the shell and the common buttons, the rest falling back",
    (_name, catalogue) => {
      const m = messagesFor(catalogue.code);
      for (const key of ["Contracts", "Sign out", "Save", "Cancel", "Nothing matches"]) {
        expect(m[key], key).toBeTruthy();
      }
      expect(coverage(catalogue, SOURCE_MESSAGES)).toBeGreaterThanOrEqual(35);
      for (const missing of untranslated(catalogue, SOURCE_MESSAGES)) {
        expect(translate(m, missing)).toBe(missing);
      }
    },
  );

  it("every translation is a draft until a fluent speaker has reviewed it", () => {
    expect(CATALOGUES.every((c) => c.reviewed === false)).toBe(true);
    expect(offeredLanguages(CATALOGUES, true).map((o) => o.code)).toEqual(["en"]);
    expect(offeredLanguages(CATALOGUES, false)).toHaveLength(4);
  });

  it("no message of the app is listed twice or uses a long dash", () => {
    expect(new Set(SOURCE_MESSAGES).size).toBe(SOURCE_MESSAGES.length);
    expect(SOURCE_MESSAGES.some((s) => s.includes(LONG_DASH))).toBe(false);
  });

  it("reports what is wrong with a catalogue", () => {
    const bad = {
      ...draft,
      messages: {
        Save: `Sunga ${LONG_DASH} nomba`,
        Cancel: " ",
        "{count} unread": "ifishilabelengwa",
        Bogus: "x",
      },
    } as unknown as Catalogue;
    expect(catalogueProblems(bad, SOURCE_MESSAGES)).toEqual([
      '"Save" uses a long dash',
      '"{count} unread" must keep the same {markers}',
      '"Bogus" is not a message of the app',
    ]);
    expect(coverage(draft, [])).toBe(100);
    expect(coverage(draft, ["Save", "Cancel", "Delete", "Open"])).toBe(25);
    expect(untranslated(draft, ["Save", "Cancel"])).toEqual(["Cancel"]);
  });
});
