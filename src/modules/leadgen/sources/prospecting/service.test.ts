import { describe, expect, it } from "vitest";

import { source } from "./index";
import items from "./fixtures/items.json";
import {
  PROSPECT_CONFIDENCE,
  PROSPECTING_DEFAULT_CONFIG,
  fixtureCandidates,
  knownCompany,
  matchesSignal,
  pickFixtures,
  prospectConfidence,
  prospectItem,
  prospectQueries,
  prospectRef,
  scheduleLabel,
  withinWindow,
  type ProspectCandidate,
  type ProspectProfile,
} from "./service";

// E13-33, from the ticket's criteria: the search phrases come from the lead profile, a
// confidence table in code (named company, dated within the window, matched signal), pages
// with no named company, the organisation's own customers and recent rejections add nothing,
// a per-run cap bounds the work, and fixtures make a run repeatable with the network off.

const NOW = new Date("2026-12-08T08:00:00.000Z");
const days = (n: number) => new Date(NOW.getTime() - n * 24 * 3600_000);

const PROFILE: ProspectProfile = {
  sectorKeys: ["EDUCATION_HEALTH"],
  sectorNames: ["Healthcare"],
  towns: ["Lusaka"],
  regions: ["Copperbelt"],
  signals: ["new wing", "new branch"],
  searchPhrases: ["hospital expansion"],
  buyerRoles: ["Head of IT"],
};
const EMPTY: ProspectProfile = {
  sectorKeys: [],
  sectorNames: [],
  towns: [],
  regions: [],
  signals: [],
  searchPhrases: [],
  buyerRoles: [],
};

function candidate(over: Partial<ProspectCandidate> = {}): ProspectCandidate {
  return {
    company: "Kalulu Private Hospital",
    happening: "Opening a new wing in Ibex Hill.",
    whyItFits: "A new wing needs links.",
    town: "Lusaka",
    sectorKey: "EDUCATION_HEALTH",
    url: "https://news.example.com/kalulu",
    title: "Kalulu opens a wing",
    quote: "Kalulu Private Hospital is opening a new wing in Ibex Hill.",
    publishedAt: days(5),
    people: [{ name: "Joseph Tembo", role: "Head of IT", email: null, phone: "+260 97 412 3301" }],
    ...over,
  };
}

describe("the source definition", () => {
  it("is built, reviewed first, weekly, on Growth, and loads its run", async () => {
    expect(source.key).toBe("prospecting");
    expect(source.built).toBe(true);
    expect(source.reviewFirst).toBe(true);
    expect(source.plan).toBe("GROWTH");
    expect(source.defaultIntervalMinutes).toBe(7 * 24 * 60);
    expect(source.load).toBeTypeOf("function");
    expect(source.configSchema.safeParse({}).success).toBe(true);
  });

  it("refuses settings outside the caps", () => {
    expect(source.configSchema.safeParse({ maxSearches: 50 }).success).toBe(false);
    expect(source.configSchema.safeParse({ maxPages: 0 }).success).toBe(false);
  });
});

describe("prospectQueries", () => {
  it("builds the searches from the profile: own phrases first, then signal by sector, in a place", () => {
    const q = prospectQueries(PROFILE, { ...PROSPECTING_DEFAULT_CONFIG, maxSearches: 10 });
    expect(q[0]).toBe("hospital expansion Lusaka");
    expect(q).toContain("Healthcare new wing Lusaka");
    expect(q).toContain("Healthcare new branch Copperbelt");
  });

  it("adds the source's own phrases and places", () => {
    const q = prospectQueries(EMPTY, {
      ...PROSPECTING_DEFAULT_CONFIG,
      searchPhrases: ["data centre"],
      regions: ["Ndola"],
    });
    expect(q).toEqual(["data centre Ndola"]);
  });

  it("is capped per run and has no repeats", () => {
    const q = prospectQueries(
      { ...PROFILE, signals: ["a1 one", "b2 two", "c3 three", "d4 four"], searchPhrases: [] },
      { ...PROSPECTING_DEFAULT_CONFIG, maxSearches: 2 },
    );
    expect(q).toHaveLength(2);
    expect(new Set(q).size).toBe(2);
  });

  it("is empty when the profile has nothing to search for", () => {
    expect(prospectQueries(EMPTY, PROSPECTING_DEFAULT_CONFIG)).toEqual([]);
  });
});

describe("the confidence table", () => {
  it("adds up what the candidate has", () => {
    expect(
      prospectConfidence({
        namedCompany: true,
        datedInWindow: true,
        matchedSignal: true,
        namedContact: true,
      }),
    ).toBe(100);
    expect(
      prospectConfidence({
        namedCompany: true,
        datedInWindow: false,
        matchedSignal: true,
        namedContact: false,
      }),
    ).toBe(PROSPECT_CONFIDENCE.namedCompany + PROSPECT_CONFIDENCE.matchedSignal);
  });

  it("is zero with no named company", () => {
    expect(
      prospectConfidence({
        namedCompany: false,
        datedInWindow: true,
        matchedSignal: true,
        namedContact: true,
      }),
    ).toBe(0);
  });
});

describe("filters", () => {
  it("a date counts only inside the window", () => {
    expect(withinWindow(days(10), NOW, 90)).toBe(true);
    expect(withinWindow(days(120), NOW, 90)).toBe(false);
    expect(withinWindow(null, NOW, 90)).toBe(false);
  });

  it("a signal matches by its words", () => {
    expect(matchesSignal("They are opening a new wing", ["new wing"])).toBe(true);
    expect(matchesSignal("Quarterly results", ["new wing"])).toBe(false);
  });

  it("customers and rejections match by name, ignoring case and legal suffixes", () => {
    expect(knownCompany("Kalulu Private Hospital Ltd", ["kalulu private hospital"])).toBe(true);
    expect(knownCompany("Mosi Agro Exporters", ["kalulu private hospital"])).toBe(false);
    expect(knownCompany("  ", [])).toBe(true);
  });
});

describe("fixtures", () => {
  const all = fixtureCandidates(items, NOW);

  it("every fixture row is a valid, fictional, recent candidate", () => {
    expect(all.length).toBe((items as unknown[]).length);
    expect(all.length).toBeGreaterThanOrEqual(10);
    for (const c of all) {
      expect(new URL(c.url).hostname.endsWith("example.com")).toBe(true);
      expect(withinWindow(c.publishedAt, NOW, 90)).toBe(true);
    }
  });

  it("leaves out bad rows instead of throwing", () => {
    expect(fixtureCandidates([{ company: "" }, null, "x"], NOW)).toEqual([]);
    expect(fixtureCandidates("not a list", NOW)).toEqual([]);
  });

  it("picks the best fit for the profile first, up to the cap", () => {
    const picked = pickFixtures(all, PROFILE, { known: [], refs: new Set() }, 3);
    expect(picked).toHaveLength(3);
    expect(picked[0]!.sectorKey).toBe("EDUCATION_HEALTH");
    expect(picked[0]!.town).toBe("Lusaka");
  });

  it("skips known companies and ones already suggested, so a re-run offers new ones", () => {
    const first = pickFixtures(all, PROFILE, { known: [], refs: new Set() }, 2);
    const refs = new Set(first.map(prospectRef));
    const next = pickFixtures(all, PROFILE, { known: ["Lusaka East Medical Centre"], refs }, 20);
    expect(next.map((c) => c.company)).not.toContain(first[0]!.company);
    expect(next.map((c) => c.company)).not.toContain("Lusaka East Medical Centre");
  });
});

describe("prospectItem", () => {
  it("is a Suggested-source WEB item with the page as evidence and the people found", () => {
    const item = prospectItem(candidate(), {
      now: NOW,
      windowDays: 90,
      signals: ["new wing"],
      sectorKeys: ["EDUCATION_HEALTH"],
    });
    expect(item.channel).toBe("WEB");
    expect(item.sourceKey).toBe("prospecting");
    expect(item.channelRef).toBe(prospectRef(candidate()));
    expect(item.company).toBe("Kalulu Private Hospital");
    expect(item.contactName).toBe("Joseph Tembo");
    expect(item.phone).toBe("+260 97 412 3301");
    expect(item.sector).toBe("EDUCATION_HEALTH");
    expect(item.confidence).toBe(100);
    expect(item.evidence?.[0]).toMatchObject({
      url: "https://news.example.com/kalulu",
      snippet: "Kalulu Private Hospital is opening a new wing in Ibex Hill.",
    });
    expect(item.enrichment?.people?.value).toEqual(["Joseph Tembo, Head of IT, +260 97 412 3301"]);
    expect(item.enrichment?.whatIsHappening?.url).toBe("https://news.example.com/kalulu");
  });

  it("leaves a sector the organisation does not have off the lead", () => {
    const item = prospectItem(candidate({ sectorKey: "MINING" }), {
      now: NOW,
      windowDays: 90,
      signals: [],
      sectorKeys: ["EDUCATION_HEALTH"],
    });
    expect(item.sector).toBeNull();
  });
});

describe("scheduleLabel", () => {
  it("says the schedule in words", () => {
    expect(scheduleLabel(7 * 24 * 60)).toBe("Every week");
    expect(scheduleLabel(24 * 60)).toBe("Every day");
    expect(scheduleLabel(360)).toBe("Every 6 hours");
    expect(scheduleLabel(null)).toBe("Only when you search");
  });
});
