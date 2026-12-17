import { describe, expect, it } from "vitest";

import { buildDemo, demoStageHistory, SEED_TODAY } from "./seed-demo";
import { seedAccounts, seedUsers } from "./seed-data";

// E10-01: seed v1, from docs/05-qa/03-demo-data-seed-spec.md. The v0 accounts stay as they are and
// the demo builds around them, so `allAccounts` counts both.
const demo = buildDemo();
const allAccounts = [...seedAccounts(), ...demo.accounts];
const count = <T>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;
const DAY = 86_400_000;

describe("accounts", () => {
  it("has 60, by sector, with the Tier 1 counts", () => {
    expect(allAccounts).toHaveLength(60);
    const want: Record<string, [number, number]> = {
      BANKING: [10, 3],
      MINING: [9, 3],
      TELECOMS: [6, 2],
      GOVERNMENT: [10, 2],
      NGO: [7, 1],
      RETAIL: [7, 1],
      ENERGY: [6, 2],
      EDUCATION_HEALTH: [5, 0],
    };
    for (const [sector, [n, tier1]] of Object.entries(want)) {
      const here = allAccounts.filter((a) => a.sector === sector);
      expect(here, sector).toHaveLength(n);
      expect(
        count(here, (a) => a.tier === "TIER1"),
        `${sector} Tier 1`,
      ).toBe(tier1);
    }
  });

  it("has the lifecycle mix and the six cities", () => {
    const by = (l: string) => count(allAccounts, (a) => a.lifecycle === l);
    expect([by("ACTIVE"), by("ONBOARDING"), by("PROSPECT"), by("AT_RISK"), by("CHURNED")]).toEqual([
      35, 10, 10, 4, 1,
    ]);
    const cities = new Set(demo.accounts.map((a) => a.city));
    expect([...cities].sort()).toEqual([
      "Chipata",
      "Kitwe",
      "Livingstone",
      "Lusaka",
      "Ndola",
      "Solwezi",
    ]);
  });

  it("uses unique names, none of them real organisations", () => {
    const names = allAccounts.map((a) => a.name);
    expect(new Set(names).size).toBe(60);
    expect(names.join("; ")).not.toMatch(
      /Ministry of Health|\bZRA\b|\bZESCO\b|\bUNZA\b|Shoprite|Levy Mwanawasa/,
    );
  });
});

describe("contacts", () => {
  it("has 180, three an account on average, with Zambian names and the spec's titles", () => {
    expect(demo.contacts).toHaveLength(180);
    const surnames = [
      "Mutale",
      "Chanda",
      "Bwalya",
      "Mwila",
      "Nkonde",
      "Chileshe",
      "Zulu",
      "Phiri",
      "Banda",
      "Tembo",
      "Mwanza",
      "Sakala",
    ];
    expect(demo.contacts.every((c) => surnames.includes(c.lastName))).toBe(true);
    const titles = ["CIO", "CFO", "Head of IT", "Procurement Manager", "Operations Director"];
    expect(demo.contacts.every((c) => titles.includes(c.title))).toBe(true);
  });

  // Page review: "Lewis Chanda" was on today's list twice, two contacts with one name.
  it("gives every contact a name of their own, never a user's", () => {
    const names = demo.contacts.map((c) => `${c.firstName} ${c.lastName}`);
    expect(new Set(names).size).toBe(names.length);
    const users = new Set(seedUsers().map((u) => u.name));
    expect(names.filter((n) => users.has(n))).toEqual([]);
  });
});

describe("subscriptions", () => {
  const subs = [
    ...seedAccounts().map((a) => ({
      name: a.name,
      codes: a.subscriptions,
      sector: a.sector,
      sites: a.sites,
    })),
    ...demo.accounts.map((a) => ({
      name: a.name,
      codes: a.subscriptions,
      sector: a.sector,
      sites: a.sites,
    })),
  ];
  const total = subs.reduce((n, a) => n + a.codes.length, 0);
  const has = (a: { codes: string[] }, c: string) => a.codes.includes(c);

  it("has 110 in all", () => {
    expect(total).toBe(110);
  });

  it("leaves the whitespace patterns the recommender rules need", () => {
    expect(count(subs, (a) => has(a, "COLO") && !has(a, "DRAAS"))).toBeGreaterThanOrEqual(12);
    expect(count(subs, (a) => has(a, "CLOUD") && !has(a, "BACKUP"))).toBeGreaterThanOrEqual(10);
    expect(
      count(
        subs,
        (a) => ["BANKING", "GOVERNMENT"].includes(a.sector) && has(a, "FIB") && !has(a, "MSEC"),
      ),
    ).toBeGreaterThanOrEqual(8);
    expect(
      count(subs, (a) => a.sites > 1 && has(a, "FIB") && !has(a, "MPLS")),
    ).toBeGreaterThanOrEqual(6);
  });
});

describe("opportunities", () => {
  const opps = demo.opportunities;

  it("has 150 with the stage mix 40/35/35/25, 10 won, 5 lost", () => {
    expect(opps).toHaveLength(150);
    const by = (s: string) => count(opps, (o) => o.stage === s);
    expect([
      by("QUALIFY"),
      by("DISCOVER"),
      by("PROPOSE"),
      by("NEGOTIATE"),
      by("CLOSED_WON"),
      by("CLOSED_LOST"),
    ]).toEqual([40, 35, 35, 25, 10, 5]);
  });

  it("keeps amounts between K40k and K2.4m and open close dates within two quarters", () => {
    expect(opps.every((o) => o.amount >= 40_000_00 && o.amount <= 2_400_000_00)).toBe(true);
    const open = opps.filter((o) => !o.stage.startsWith("CLOSED"));
    expect(
      open.every(
        (o) =>
          o.closeDate > SEED_TODAY && o.closeDate.getTime() - SEED_TODAY.getTime() <= 183 * DAY,
      ),
    ).toBe(true);
  });

  it("has about 15% with a competitor and 40% with budget confirmed", () => {
    expect(count(opps, (o) => o.competitorPresent)).toBe(23);
    expect(count(opps, (o) => o.budgetConfirmed)).toBe(60);
  });

  it("includes the spec's worked example, Zambezi Commercial Bank - DRaaS, at 58/GOLD", () => {
    const ex = opps.find((o) => o.name === "Zambezi Commercial Bank - DRaaS");
    expect(ex).toMatchObject({
      account: "Zambezi Commercial Bank",
      stage: "NEGOTIATE",
      score: 58,
      grade: "GOLD",
    });
    expect(ex?.committee.map((m) => m.role).sort()).toEqual(["CHAMPION", "ECONOMIC_BUYER"]);
  });

  // Changed with the seed alignment (E4-05 follow-up): this used to ask for 8 Platinum deals, 4
  // of them with no activity for over 30 days. The scoring spec makes that impossible: an open
  // deal only reaches 75 in Negotiate with every factor at 1.0, and more than 7 days without
  // activity already takes it below 75. The seed spec asks for at least 4 Platinum and 10 Gold,
  // and for quiet high-grade deals for the insight; those are checked here against grades the
  // scoring rules really produce (prisma/seed-engine.test.ts checks them against the engine).
  it("has every grade, at least 4 Platinum and 10 Gold, 4 of the Gold or better quiet for 10+ days", () => {
    const grades = new Set(opps.map((o) => o.grade));
    expect([...grades].sort()).toEqual(["BRONZE", "GOLD", "PLATINUM", "SILVER"]);
    const platinum = opps.filter((o) => o.grade === "PLATINUM");
    expect(platinum.length).toBeGreaterThanOrEqual(4);
    expect(count(opps, (o) => o.grade === "GOLD")).toBeGreaterThanOrEqual(10);
    expect(
      count(
        opps.filter((o) => o.grade === "PLATINUM" || o.grade === "GOLD"),
        (o) => SEED_TODAY.getTime() - o.lastActivityAt.getTime() >= 10 * DAY,
      ),
    ).toBeGreaterThanOrEqual(4);
  });

  it("keeps each grade's score in its band (scoring spec)", () => {
    const band = {
      PLATINUM: [75, 100],
      GOLD: [55, 74],
      SILVER: [35, 54],
      BRONZE: [0, 34],
    } as const;
    expect(opps.every((o) => o.score >= band[o.grade][0] && o.score <= band[o.grade][1])).toBe(
      true,
    );
  });

  it("marks closed deals: won with a win date, lost with a reason", () => {
    expect(opps.filter((o) => o.stage === "CLOSED_WON").every((o) => o.wonAt)).toBe(true);
    expect(opps.filter((o) => o.stage === "CLOSED_LOST").every((o) => o.lostReason)).toBe(true);
  });
});

describe("engagement events", () => {
  const ev = demo.events;
  it("has 600 over the last 12 months: 25 DC tours, 60 demos, 40 events, the rest meetings, calls and emails", () => {
    expect(ev).toHaveLength(600);
    const by = (t: string) => count(ev, (e) => e.type === t);
    expect([by("DC_TOUR"), by("DEMO"), by("EVENT")]).toEqual([25, 60, 40]);
    expect(
      ev.every((e) =>
        ["DC_TOUR", "DEMO", "EVENT", "MEETING", "CALL", "EMAIL_IN", "EMAIL_OUT"].includes(e.type),
      ),
    ).toBe(true);
    expect(
      ev.every(
        (e) =>
          e.occurredAt <= SEED_TODAY && SEED_TODAY.getTime() - e.occurredAt.getTime() <= 366 * DAY,
      ),
    ).toBe(true);
  });

  it("gives accounts that toured the data centre a higher win rate", () => {
    const toured = new Set(ev.filter((e) => e.type === "DC_TOUR").map((e) => e.account));
    const closed = demo.opportunities.filter((o) => o.stage.startsWith("CLOSED"));
    const rate = (xs: typeof closed) =>
      count(xs, (o) => o.stage === "CLOSED_WON") / Math.max(xs.length, 1);
    expect(rate(closed.filter((o) => toured.has(o.account)))).toBeGreaterThan(
      rate(closed.filter((o) => !toured.has(o.account))),
    );
  });
});

describe("contracts", () => {
  it("has 25: 15 active, 5 signed, 3 sent, 2 draft; 6 end within 90 days", () => {
    const c = demo.contracts;
    expect(c).toHaveLength(25);
    const by = (s: string) => count(c, (x) => x.status === s);
    expect([by("ACTIVE"), by("SIGNED"), by("SENT"), by("DRAFT")]).toEqual([15, 5, 3, 2]);
    expect(
      count(
        c,
        (x) => x.endDate > SEED_TODAY && x.endDate.getTime() - SEED_TODAY.getTime() <= 90 * DAY,
      ),
    ).toBe(6);
  });
});

describe("determinism", () => {
  it("builds the same data every time", () => {
    expect(JSON.stringify(buildDemo())).toBe(JSON.stringify(demo));
  });
});

describe("demoStageHistory (E17-02)", () => {
  const base = {
    createdAt: new Date("2026-01-01T00:00:00Z"),
    lastActivityAt: new Date("2026-01-31T00:00:00Z"),
    wonAt: null,
  };

  it("walks from Qualify to an open deal's stage, ending when it was last touched", () => {
    const h = demoStageHistory({ ...base, name: "ab", stage: "PROPOSE" });
    expect(h[0]).toMatchObject({ fromStage: null, toStage: "QUALIFY", at: base.createdAt });
    expect(h.at(-1)).toMatchObject({ toStage: "PROPOSE", at: base.lastActivityAt });
    for (let i = 1; i < h.length; i++) expect(h[i]!.fromStage).toBe(h[i - 1]!.toStage);
  });

  it("a won deal passes every stage; a lost one ends lost; every fifth goes back once", () => {
    const demo = buildDemo();
    const histories = demo.opportunities.map((o) => ({ o, h: demoStageHistory(o) }));
    for (const { o, h } of histories) {
      expect(h.at(-1)!.toStage).toBe(o.stage);
      if (o.stage === "CLOSED_WON") expect(h.map((x) => x.toStage)).toContain("NEGOTIATE");
      const times = h.map((x) => x.at.getTime());
      expect([...times].sort((a, b) => a - b)).toEqual(times);
    }
    expect(
      histories.some(({ h }) =>
        h.some((x) => x.fromStage === "PROPOSE" && x.toStage === "DISCOVER"),
      ),
    ).toBe(true);
  });
});
