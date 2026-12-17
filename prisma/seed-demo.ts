import type {
  CommitteeRole,
  ContractStatus,
  EngagementType,
  Grade,
  Lifecycle,
  Stance,
  Tier,
} from "@prisma/client";

import type { SectorKey } from "../src/modules/sectors/types";

import { seedAccounts, seedUsers, type SeedAccount } from "./seed-data";

// The demo organisation keeps the standard stages (E12-17): the keys every organisation starts
// with (DefaultStage in src/modules/pipeline/types.ts).
type Stage = "QUALIFY" | "DISCOVER" | "PROPOSE" | "NEGOTIATE" | "CLOSED_WON" | "CLOSED_LOST";

/**
 * Seed v1 (E10-01): the demo data around the five v0 accounts, per
 * docs/05-qa/03-demo-data-seed-spec.md. Pure and deterministic (a seeded generator, no faker),
 * so it is unit-tested (seed-demo.test.ts); prisma/seed.ts writes it.
 *
 * Dates are relative to the start of the day the seed runs, so the demo always looks current:
 * deals close in the next two quarters, activity is recent, some Platinum deals are stale.
 */

const DAY = 86_400_000;

/** Midnight UTC today: the demo's "now". */
export const SEED_TODAY = new Date(Math.floor(Date.now() / DAY) * DAY);

// ---------- subscription start dates ----------

/** The oldest subscriptions: before last year, so they count in every comparison. */
const LONG_STANDING = new Date("2025-01-01T00:00:00Z");
/** Sectors that signed a lot of new services this quarter, so the index shows movement. */
const GROWING: readonly SectorKey[] = ["MINING", "ENERGY", "NGO"];

/**
 * When a demo account's subscription started. Most are long-standing; some started within the
 * last year (growth year on year); and in the growing sectors about half started this quarter
 * (growth quarter on quarter, and a change in the sector ranking, TC-51).
 */
export function demoSubscriptionStart(sector: SectorKey, account: number, product: number): Date {
  const quarterStart = Date.UTC(
    SEED_TODAY.getUTCFullYear(),
    Math.floor(SEED_TODAY.getUTCMonth() / 3) * 3,
    1,
  );
  if (GROWING.includes(sector) && (account + product) % 2 === 0) {
    // This quarter, but never in the future on the first days of a quarter.
    return new Date(
      Math.min(SEED_TODAY.getTime(), Math.max(quarterStart, SEED_TODAY.getTime() - 20 * DAY)),
    );
  }
  if ((account + product) % 5 === 0) return new Date(SEED_TODAY.getTime() - 200 * DAY);
  return LONG_STANDING;
}

// ---------- deterministic randomness ----------

function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]!,
    shuffle: <T>(xs: T[]) => {
      const out = [...xs];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    },
  };
}

const repeat = <T>(value: T, n: number): T[] => Array.from({ length: n }, () => value);
const daysAgo = (n: number) => new Date(SEED_TODAY.getTime() - n * DAY);
const daysAhead = (n: number) => new Date(SEED_TODAY.getTime() + n * DAY);

// ---------- the spec's tables ----------

const SECTORS: Record<SectorKey, { count: number; tier1: number; names: string[] }> = {
  BANKING: {
    count: 10,
    tier1: 3,
    names: [
      "Copperbelt Savings",
      "Kafue Microfinance",
      "Chambeshi Credit Union",
      "Lusaka Trust Bank",
      "Luangwa Building Society",
      "Kabwe Capital",
      "Mpika Mutual",
      "Northern Rural Finance",
      "Sable Investment Bank",
    ],
  },
  MINING: {
    count: 9,
    tier1: 3,
    names: [
      "Copperline Metals",
      "Redstone Minerals",
      "Solwezi Ore Holdings",
      "Kitwe Smelting Works",
      "Ndola Copper Refiners",
      "Mkushi Emerald Co",
      "Kasempa Gold Exploration",
      "Chingola Haulage and Mining",
    ],
  },
  TELECOMS: {
    count: 6,
    tier1: 2,
    names: [
      "Lusaka Fibre Co",
      "Northern ISP",
      "Zambezi Wireless",
      "Copperbelt Tower Co",
      "Livingstone Broadband",
    ],
  },
  GOVERNMENT: {
    count: 10,
    tier1: 2,
    names: [
      "Mwembeshi Health Directorate",
      "Revenue Analytics Agency",
      "Lukanga Municipal Council",
      "National Records Bureau",
      "Water Resources Board",
      "Road Safety Directorate",
      "Kitwe District Office",
      "Lands Registry Unit",
      "Agriculture Statistics Office",
      "Public Procurement Hub",
    ],
  },
  NGO: {
    count: 7,
    tier1: 1,
    names: [
      "Bright Futures Trust",
      "Clean Springs Foundation",
      "Regional Development Partners Office",
      "Rural Schools Alliance",
      "Health Access Network",
      "Green Valley Trust",
      "Women in Enterprise Network",
    ],
  },
  RETAIL: {
    count: 7,
    tier1: 1,
    names: [
      "PickBuy",
      "Lusaka Agro Supplies",
      "Copper Home Stores",
      "FreshFarm Markets",
      "Zambezi Pharmacies",
      "Kitwe Hardware Depot",
    ],
  },
  ENERGY: {
    count: 6,
    tier1: 2,
    names: [
      "GridLine Power Distribution",
      "Kariba Power Services",
      "Sunridge Solar",
      "Kafue Hydro Services",
      "Copperbelt Fuel Logistics",
    ],
  },
  EDUCATION_HEALTH: {
    count: 5,
    tier1: 0,
    names: [
      "Kalingalinga University ICT",
      "Riverside General Hospital",
      "Meridian College",
      "Lakeside Medical Centre",
      "Northern Polytechnic",
    ],
  },
};

const LIFECYCLE_MIX: Record<Lifecycle, number> = {
  ACTIVE: 35,
  ONBOARDING: 10,
  PROSPECT: 10,
  AT_RISK: 4,
  CHURNED: 1,
};
const CITIES = ["Lusaka", "Kitwe", "Ndola", "Solwezi", "Livingstone", "Chipata"] as const;
const FIRST_NAMES = [
  "Ruth",
  "Joseph",
  "Mercy",
  "Daniel",
  "Precious",
  "Moses",
  "Grace",
  "Brian",
  "Esther",
  "Kelvin",
  "Natasha",
  "Peter",
  "Memory",
  "Charles",
  "Agness",
  "Lewis",
];
const SURNAMES = [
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
const TITLES = ["CIO", "CFO", "Head of IT", "Procurement Manager", "Operations Director"] as const;

/**
 * The name at these places in the lists, or the next one nobody has yet: the other surnames
 * first, then the next first name. Page review: two people called Lewis Chanda read as one
 * person on today's list twice, so every demo contact gets a name of their own.
 */
function freeName(first: number, last: number, taken: Set<string>): [string, string] {
  for (let step = 0; step < FIRST_NAMES.length * SURNAMES.length; step++) {
    const firstName =
      FIRST_NAMES[(first + Math.floor(step / SURNAMES.length)) % FIRST_NAMES.length]!;
    const lastName = SURNAMES[(last + step) % SURNAMES.length]!;
    if (!taken.has(`${firstName} ${lastName}`)) {
      taken.add(`${firstName} ${lastName}`);
      return [firstName, lastName];
    }
  }
  throw new Error("The demo has more contacts than names");
}

const SUBSCRIPTION_TOTAL = 110;
/** Two-product bundles, cycled. They leave the whitespace the recommender rules look for. */
const PAIRS = [
  ["COLO", "FIB"],
  ["CLOUD", "FIB"],
  ["FIB", "VOICE"],
  ["COLO", "CLOUD"],
  ["FIB", "MPLS"],
  ["COLO", "DRAAS"],
  ["CLOUD", "BACKUP"],
  ["COLO", "FIB"],
] as const;
const SINGLES = [["FIB"], ["COLO"], ["CLOUD"]] as const;

const STAGE_MIX: [Stage, number][] = [
  ["QUALIFY", 40],
  ["DISCOVER", 35],
  ["PROPOSE", 35],
  ["NEGOTIATE", 25],
  ["CLOSED_WON", 10],
  ["CLOSED_LOST", 5],
];
const STAGE_PROBABILITY: Record<Stage, number> = {
  QUALIFY: 0.1,
  DISCOVER: 0.25,
  PROPOSE: 0.5,
  NEGOTIATE: 0.75,
  CLOSED_WON: 1,
  CLOSED_LOST: 0,
};
const DEAL_PRODUCTS = ["COLO", "FIB", "CLOUD", "DRAAS", "BACKUP", "MPLS", "MSEC", "VOICE"];
const LOST_REASONS = ["Price", "Chose a competitor", "No budget", "Timing", "No decision"];
const BUDGET_CONFIRMED = 60; // 40% of 150
const COMPETITORS = 23; // 15% of 150
const EVENT_TOTAL = 600;

/** Active, well-engaged accounts that host the deals that grade well. */
const HOT_ACCOUNTS = 12;
const PLATINUM_DEALS = 6;
/** Plain deals left with no activity for over 30 days, for the stale downgrade (TC-23). */
const QUIET_PLAIN_DEALS = 6;
const EXAMPLE_ACCOUNT = "Zambezi Commercial Bank";
/** The worked example's engagement: 2 demos (40) + a meeting (8) + 4 replied emails (12) = 60. */
const EXAMPLE_EVENTS: [EngagementType, number][] = [
  ["DEMO", 12],
  ["DEMO", 40],
  ["MEETING", 6],
  ["EMAIL_IN", 4],
  ["EMAIL_IN", 9],
  ["EMAIL_IN", 20],
  ["EMAIL_IN", 33],
];
const HOT_EVENTS: EngagementType[] = [
  "DEMO",
  "DEMO",
  "DEMO",
  "EVENT",
  "EVENT",
  "MEETING",
  "MEETING",
  "MEETING",
];

/**
 * What kind of deal this is. The profile sets the facts; the scoring rules turn them into the
 * grade: "platinum" has all four roles with the buyer engaged, "gold" three roles, "quietGold"
 * the same but untouched for 10 to 13 days, "silver" the buyer and a champion.
 */
type Profile =
  "example" | "platinum" | "gold" | "quietGold" | "silver" | "plain" | "quiet" | "won" | "lost";

type Member = { contact: number; role: CommitteeRole; engaged: boolean };
type DealProfile = Exclude<Profile, "example" | "quiet">;
const COMMITTEE: Record<DealProfile, Member[]> = {
  platinum: [
    { contact: 0, role: "ECONOMIC_BUYER", engaged: true },
    { contact: 1, role: "CHAMPION", engaged: true },
    { contact: 2, role: "TECHNICAL_BUYER", engaged: true },
    { contact: 3, role: "PROCUREMENT", engaged: true },
  ],
  gold: [
    { contact: 0, role: "ECONOMIC_BUYER", engaged: false },
    { contact: 1, role: "CHAMPION", engaged: true },
    { contact: 2, role: "TECHNICAL_BUYER", engaged: false },
  ],
  quietGold: [
    { contact: 0, role: "ECONOMIC_BUYER", engaged: false },
    { contact: 1, role: "CHAMPION", engaged: true },
    { contact: 2, role: "TECHNICAL_BUYER", engaged: false },
  ],
  silver: [
    { contact: 0, role: "ECONOMIC_BUYER", engaged: false },
    { contact: 1, role: "CHAMPION", engaged: true },
  ],
  won: [
    { contact: 0, role: "ECONOMIC_BUYER", engaged: true },
    { contact: 1, role: "CHAMPION", engaged: true },
    { contact: 2, role: "TECHNICAL_BUYER", engaged: true },
  ],
  plain: [{ contact: 1, role: "TECHNICAL_BUYER", engaged: false }],
  lost: [],
};

// ---------- scoring ----------
//
// The seed runs in the migrate image, which ships prisma/ without src/, so it cannot import the
// scoring engine. This is a copy of the formula in docs/01-product/02-scoring-and-grading-spec.md,
// kept honest by prisma/seed-engine.test.ts: it runs the real engine over every seeded deal and
// fails if one number differs.

const ROLE_WEIGHT: Partial<Record<CommitteeRole, number>> = {
  ECONOMIC_BUYER: 0.4,
  CHAMPION: 0.3,
  TECHNICAL_BUYER: 0.2,
  PROCUREMENT: 0.1,
};
const EVENT_POINTS: Partial<Record<EngagementType, number>> = {
  DC_TOUR: 25,
  DEMO: 20,
  EVENT: 10,
  MEETING: 8,
  EMAIL_IN: 3,
};
const HEALTH: Record<Lifecycle, number> = {
  ACTIVE: 1,
  ONBOARDING: 0.9,
  PROSPECT: 0.8,
  AT_RISK: 0.5,
  CHURNED: 0.2,
};
const GRADES: Grade[] = ["PLATINUM", "GOLD", "SILVER", "BRONZE"];

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Scores every deal from its facts, as of SEED_TODAY, and stores score, grade, weighted value. */
function scoreDemo(accounts: SeedAccount[], deals: DemoOpportunity[], events: DemoEvent[]): void {
  const byName = new Map(accounts.map((a) => [a.name, a]));
  const engagement = new Map<string, number>();
  for (const e of events) {
    if (SEED_TODAY.getTime() - e.occurredAt.getTime() >= 90 * DAY) continue;
    engagement.set(e.account, (engagement.get(e.account) ?? 0) + (EVENT_POINTS[e.type] ?? 0));
  }
  const sectorMedian = new Map<SectorKey, number | null>();
  for (const a of accounts) {
    if (sectorMedian.has(a.sector)) continue;
    sectorMedian.set(
      a.sector,
      median(
        deals
          .filter((d) => d.stage !== "CLOSED_LOST" && byName.get(d.account)!.sector === a.sector)
          .map((d) => d.amount),
      ),
    );
  }
  for (const d of deals) {
    const account = byName.get(d.account)!;
    const roles = new Set(d.committee.map((m) => m.role));
    const coverage = Math.min(
      1,
      Math.round([...roles].reduce((n, r) => n + (ROLE_WEIGHT[r] ?? 0), 0) * 100) / 100,
    );
    const e = Math.min(100, engagement.get(d.account) ?? 0);
    const days = Math.floor((SEED_TODAY.getTime() - d.lastActivityAt.getTime()) / DAY);
    const recency = days <= 7 ? 1 : days <= 14 ? 0.8 : days <= 30 ? 0.5 : 0.2;
    const mid = sectorMedian.get(account.sector) ?? null;
    const size = !mid || (d.amount / mid >= 0.5 && d.amount / mid <= 2) ? 1 : 0.7;
    const p = STAGE_PROBABILITY[d.stage];
    const score = Math.min(
      100,
      Math.max(
        0,
        Math.round(
          100 *
            p *
            (0.6 + 0.4 * coverage) *
            (0.7 + (0.3 * e) / 100) *
            recency *
            size *
            HEALTH[account.lifecycle] *
            (d.competitorPresent ? 0.85 : 1) *
            (d.budgetConfirmed ? 1 : 0.7),
        ),
      ),
    );
    const buyerEngaged = d.committee.some((m) => m.role === "ECONOMIC_BUYER" && m.engaged);
    const earned: Grade =
      score >= 75 && buyerEngaged && d.budgetConfirmed
        ? "PLATINUM"
        : score >= 55 && roles.has("CHAMPION")
          ? "GOLD"
          : score >= 35
            ? "SILVER"
            : "BRONZE";
    d.score = score;
    d.grade = days > 30 ? GRADES[Math.min(GRADES.indexOf(earned) + 1, 3)]! : earned;
    d.weightedValue = Math.round(d.amount * p * (0.8 + (0.4 * score) / 100));
  }
}

// ---------- types ----------

export type DemoAccount = SeedAccount & {
  tier: Tier;
  /** Product codes with a usage figure for each. */
  usage: Record<string, number>;
};

export type DemoContact = {
  account: string;
  firstName: string;
  lastName: string;
  title: string;
  email: string;
  phone: string;
  influence: number;
  stance: Stance;
};

export type DemoOpportunity = {
  account: string;
  name: string;
  ownerEmail: string;
  stage: Stage;
  amount: number;
  closeDate: Date;
  productCodes: string[];
  competitorPresent: boolean;
  budgetConfirmed: boolean;
  score: number;
  grade: Grade;
  weightedValue: number;
  lastActivityAt: Date;
  /** When the deal was opened: 25 to 119 days before it was won or last touched. */
  createdAt: Date;
  wonAt: Date | null;
  lostReason: string | null;
  /** Indexes into the account's contacts. */
  committee: { contact: number; role: CommitteeRole; engaged: boolean }[];
};

export type DemoEvent = {
  account: string;
  opportunity: string | null;
  contact: number | null;
  type: EngagementType;
  title: string;
  occurredAt: Date;
};

export type DemoContract = {
  account: string;
  opportunity: string | null;
  title: string;
  status: ContractStatus;
  annualValue: number;
  startDate: Date;
  endDate: Date;
};

export type Demo = {
  accounts: DemoAccount[];
  contacts: DemoContact[];
  opportunities: DemoOpportunity[];
  events: DemoEvent[];
  contracts: DemoContract[];
};

// ---------- the builder ----------

export function buildDemo(): Demo {
  const rnd = generator(2026);
  const v0 = seedAccounts();
  const reps = seedUsers().filter((u) => u.role === "REP");

  // Accounts: fill each sector up to its count, Tier 1 first.
  const lifecycleLeft = { ...LIFECYCLE_MIX };
  for (const a of v0) lifecycleLeft[a.lifecycle] -= 1;
  const lifecycles = rnd.shuffle(
    (Object.entries(lifecycleLeft) as [Lifecycle, number][]).flatMap(([l, n]) => repeat(l, n)),
  );
  const accounts: DemoAccount[] = [];
  for (const [sector, spec] of Object.entries(SECTORS) as [
    SectorKey,
    (typeof SECTORS)[SectorKey],
  ][]) {
    const have = v0.filter((a) => a.sector === sector);
    let tier1Left = spec.tier1 - have.filter((a) => a.tier === "TIER1").length;
    for (const name of spec.names.slice(0, spec.count - have.length)) {
      const i = accounts.length;
      const tier: Tier = tier1Left-- > 0 ? "TIER1" : i % 2 ? "TIER2" : "TIER3";
      accounts.push({
        name,
        sector,
        tier,
        lifecycle: lifecycles[i]!,
        sites: tier === "TIER1" ? rnd.int(5, 30) : rnd.int(1, 8),
        city: CITIES[i % CITIES.length]!,
        subscriptions: [],
        usage: {},
        ownerEmail: reps[i % reps.length]!.email,
      });
    }
  }

  // Subscriptions: 110 in all with the v0 ones; two products for most, one for the rest.
  const v0Subs = v0.reduce((n, a) => n + a.subscriptions.length, 0);
  const pairs = SUBSCRIPTION_TOTAL - v0Subs - accounts.length;
  accounts.forEach((a, i) => {
    const codes = i < pairs ? PAIRS[i % PAIRS.length]! : SINGLES[i % SINGLES.length]!;
    a.subscriptions = [...codes];
    a.usage = Object.fromEntries(codes.map((c) => [c, rnd.int(15, 98)]));
  });

  const everyAccount: SeedAccount[] = [...v0, ...accounts];
  const ownerOf = new Map(everyAccount.map((a) => [a.name, a.ownerEmail]));

  // Accounts by role in the story. "Hot" accounts are active, well engaged and host the deals
  // that grade well; six of them host a Platinum deal and so need a fourth contact (Platinum
  // needs all four scoring roles on the committee, one contact each).
  const wonAccounts = everyAccount.slice(1, 11).map((a) => a.name);
  const lostAccounts = everyAccount.slice(11, 16).map((a) => a.name);
  const hotAccounts = everyAccount
    .slice(16)
    .filter((a) => a.lifecycle === "ACTIVE")
    .slice(0, HOT_ACCOUNTS)
    .map((a) => a.name);
  const platinumHosts = hotAccounts.slice(0, PLATINUM_DEALS);
  // The same number of quiet accounts have two contacts, so the total stays at 180.
  const smallAccounts = new Set(
    everyAccount
      .slice(16)
      .map((a) => a.name)
      .filter((n) => !hotAccounts.includes(n))
      .slice(0, platinumHosts.length),
  );

  // Contacts: three an account on average, each with a name of their own and never a user's.
  const contacts: DemoContact[] = [];
  const contactsOf = new Map<string, number>();
  const taken = new Set(seedUsers().map((u) => u.name));
  everyAccount.forEach((a, i) => {
    const domain = `${a.name.toLowerCase().replace(/[^a-z]+/g, "")}.example.zm`;
    const n = platinumHosts.includes(a.name) ? 4 : smallAccounts.has(a.name) ? 2 : 3;
    contactsOf.set(a.name, n);
    for (let k = 0; k < n; k++) {
      const [firstName, lastName] = freeName(i * 3 + k, i * 5 + k * 7, taken);
      contacts.push({
        account: a.name,
        firstName,
        lastName,
        title: TITLES[(i + k) % TITLES.length]!,
        email: `${firstName}.${lastName}@${domain}`.toLowerCase(),
        phone: `+26097${String(1_000_000 + i * 4 + k).slice(-7)}`,
        influence: rnd.int(2, 5),
        stance: rnd.pick(["SUPPORTER", "NEUTRAL", "NEUTRAL", "SKEPTIC"] as const),
      });
    }
  });

  // Opportunities: 150 with the stage mix. Won and lost deals sit on different accounts, so the
  // DC-tour story below holds. Each deal gets a profile: the facts (committee, budget, last
  // activity, the account it sits on) that the scoring spec turns into its grade. Nothing here
  // picks a score; `scoreDemo` computes every one from the facts at the end.
  const stages = STAGE_MIX.flatMap(([s, n]) => repeat(s, n));
  stages.splice(stages.indexOf("NEGOTIATE"), 1); // the worked example is added by hand
  const order = rnd.shuffle(stages);
  const openAccounts = everyAccount.map((a) => a.name).filter((n) => !hotAccounts.includes(n));

  const opportunities: DemoOpportunity[] = [];
  const profileOf = new Map<DemoOpportunity, Profile>();
  const add = (
    o: Omit<DemoOpportunity, "score" | "grade" | "weightedValue" | "createdAt">,
    profile: Profile,
  ) => {
    // Opened some weeks before it was won or last touched, so the deal cycle is a real number.
    const age = 25 + ((opportunities.length * 17) % 95);
    const deal: DemoOpportunity = {
      ...o,
      createdAt: new Date((o.wonAt ?? o.lastActivityAt).getTime() - age * DAY),
      score: 0,
      grade: "BRONZE",
      weightedValue: 0,
    };
    opportunities.push(deal);
    profileOf.set(deal, profile);
  };

  // The scoring spec's worked example: Negotiate, economic buyer + champion (0.7), engagement
  // 60 (set by the scripted events below), everything else at 1.0 -> 58 / GOLD.
  add(
    {
      account: "Zambezi Commercial Bank",
      name: "Zambezi Commercial Bank - DRaaS",
      ownerEmail: ownerOf.get("Zambezi Commercial Bank")!,
      stage: "NEGOTIATE",
      amount: 1_200_000_00,
      closeDate: daysAhead(45),
      productCodes: ["DRAAS"],
      competitorPresent: false,
      budgetConfirmed: true,
      lastActivityAt: daysAgo(2),
      wonAt: null,
      lostReason: null,
      committee: [
        { contact: 0, role: "ECONOMIC_BUYER", engaged: true },
        { contact: 1, role: "CHAMPION", engaged: true },
      ],
    },
    "example",
  );

  // How many deals of each stage get each profile; the rest of the stage is "plain".
  const left: Record<string, Partial<Record<DealProfile, number>>> = {
    NEGOTIATE: { platinum: PLATINUM_DEALS, gold: 7, quietGold: 4, silver: 4 },
    PROPOSE: { silver: 18 },
  };
  const nextProfile = (stage: Stage): DealProfile => {
    if (stage === "CLOSED_WON") return "won";
    if (stage === "CLOSED_LOST") return "lost";
    const plan = left[stage];
    const pick = plan && (Object.keys(plan) as DealProfile[]).find((p) => (plan[p] ?? 0) > 0);
    if (!pick) return "plain";
    plan![pick]! -= 1;
    return pick;
  };

  let won = 0;
  let lost = 0;
  let hot = 0;
  let platinum = 0;
  let quietPlain = 0;
  order.forEach((stage, i) => {
    const profile = nextProfile(stage);
    const strong = profile !== "plain" && profile !== "won" && profile !== "lost";
    const account =
      profile === "won"
        ? wonAccounts[won++ % wonAccounts.length]!
        : profile === "lost"
          ? lostAccounts[lost++ % lostAccounts.length]!
          : profile === "platinum"
            ? platinumHosts[platinum++ % platinumHosts.length]!
            : strong
              ? hotAccounts[hot++ % hotAccounts.length]!
              : openAccounts[(i * 7) % openAccounts.length]!;
    const people = contactsOf.get(account)!;
    const product = DEAL_PRODUCTS[i % DEAL_PRODUCTS.length]!;
    // Deals that grade well are a normal size for their sector; the rest are any size.
    const amount = strong
      ? Math.round(rnd.int(900_000, 1_500_000) / 1000) * 1000 * 100
      : Math.round(rnd.int(40_000, 2_400_000) / 1000) * 1000 * 100;
    const wonDate = daysAgo(rnd.int(15, 170));
    const quiet = profile === "plain" && quietPlain < QUIET_PLAIN_DEALS && i % 9 === 4;
    if (quiet) quietPlain++;
    add(
      {
        account,
        name: `${account} - ${product}${i % 3 === 2 ? " expansion" : ""}`,
        ownerEmail: ownerOf.get(account)!,
        stage,
        amount,
        closeDate:
          stage === "CLOSED_WON"
            ? wonDate
            : stage === "CLOSED_LOST"
              ? daysAgo(rnd.int(5, 120))
              : daysAhead(rnd.int(7, 180)),
        productCodes: [product],
        competitorPresent: false,
        budgetConfirmed: strong,
        lastActivityAt:
          profile === "quietGold"
            ? daysAgo(rnd.int(10, 13))
            : strong
              ? daysAgo(rnd.int(0, 5))
              : stage === "CLOSED_WON"
                ? wonDate
                : quiet
                  ? daysAgo(rnd.int(35, 60))
                  : daysAgo(rnd.int(0, 25)),
        wonAt: stage === "CLOSED_WON" ? wonDate : null,
        lostReason: stage === "CLOSED_LOST" ? LOST_REASONS[lost % LOST_REASONS.length]! : null,
        committee: COMMITTEE[profile === "plain" ? (i % 2 ? "plain" : "lost") : profile]
          .filter((m) => m.contact < people)
          .map((m) => ({ ...m, engaged: m.engaged || rnd.next() > 0.6 })),
      },
      quiet ? "quiet" : profile,
    );
  });

  // Names stay unique: number repeats.
  const seen = new Map<string, number>();
  for (const o of opportunities) {
    const n = (seen.get(o.name) ?? 0) + 1;
    seen.set(o.name, n);
    if (n > 1) o.name = `${o.name} ${n}`;
  }

  // 40% budget confirmed and 15% with a competitor, deterministically. The deals that grade
  // well already have a budget and never a competitor; the rest are topped up from the others.
  const plain = opportunities.filter((o) =>
    ["plain", "quiet", "won", "lost"].includes(profileOf.get(o)!),
  );
  for (const o of plain) {
    if (opportunities.filter((x) => x.budgetConfirmed).length >= BUDGET_CONFIRMED) break;
    if (o.stage === "CLOSED_WON" || o.committee.length > 0) o.budgetConfirmed = true;
  }
  for (const o of plain) {
    if (opportunities.filter((x) => x.budgetConfirmed).length >= BUDGET_CONFIRMED) break;
    o.budgetConfirmed = true;
  }
  plain
    .filter((_, i) => i % 4 === 3)
    .slice(0, COMPETITORS)
    .forEach((o) => (o.competitorPresent = true));

  // Engagement: 600 over the last year. DC tours go to the accounts that won (and never to those
  // that lost), so tour attendees show the higher win rate. Hot accounts get a scripted run of
  // recent demos, events and meetings worth over 100 points; the worked example's account gets
  // exactly 60 points in the last 90 days.
  const pool: Record<"DC_TOUR" | "DEMO" | "EVENT", number> = { DC_TOUR: 25, DEMO: 60, EVENT: 40 };
  const TITLE: Record<string, string> = {
    DC_TOUR: "Data-centre tour",
    DEMO: "Product demo",
    EVENT: "Attended the Infratel tech breakfast",
    MEETING: "Account review meeting",
    CALL: "Follow-up call",
    EMAIL_IN: "Replied to the proposal email",
    EMAIL_OUT: "Sent pricing and next steps",
  };
  const events: DemoEvent[] = [];
  const noLink = new Set(
    opportunities
      .filter((o) => ["quietGold", "quiet"].includes(profileOf.get(o)!))
      .map((o) => o.name),
  );
  const dealsOf = new Map<string, string[]>();
  for (const o of opportunities) {
    if (noLink.has(o.name) || hotAccounts.includes(o.account) || o.account === EXAMPLE_ACCOUNT)
      continue;
    dealsOf.set(o.account, [...(dealsOf.get(o.account) ?? []), o.name]);
  }
  const log = (account: string, type: EngagementType, days: number, link = false) => {
    const i = events.length;
    if (type in pool) pool[type as keyof typeof pool] -= 1;
    const deals = link ? (dealsOf.get(account) ?? []) : [];
    events.push({
      account,
      opportunity: deals.length && i % 2 === 0 ? deals[i % deals.length]! : null,
      contact: i % 3,
      type,
      title: `${TITLE[type]} - ${account}`,
      occurredAt: daysAgo(days),
    });
  };
  /** Never on the edge of the 90-day window, so the score is the same all day. */
  const anyDay = () => {
    const d = rnd.int(0, 364);
    return d >= 88 && d <= 92 ? d + 6 : d;
  };

  // The worked example: 2 demos (40) + a meeting (8) + 4 replied emails (12) = 60.
  for (const [type, days] of EXAMPLE_EVENTS) log(EXAMPLE_ACCOUNT, type, days);
  for (const days of [120, 190, 260, 330]) log(EXAMPLE_ACCOUNT, "CALL", days);
  // Hot accounts: 3 demos (60) + 2 events (20) + 3 meetings (24) = 104, capped at 100.
  for (const account of hotAccounts) {
    for (const type of HOT_EVENTS) log(account, type, rnd.int(8, 80));
  }
  // The tours, on the accounts that won.
  for (let i = 0; pool.DC_TOUR > 0; i++)
    log(wonAccounts[i % wonAccounts.length]!, "DC_TOUR", anyDay());
  // Everything else, spread over every account that did not lose a deal.
  const others = everyAccount
    .map((a) => a.name)
    .filter((n) => !lostAccounts.includes(n) && !hotAccounts.includes(n) && n !== EXAMPLE_ACCOUNT);
  const rest: EngagementType[] = ["MEETING", "CALL", "EMAIL_IN", "EMAIL_OUT"];
  for (let i = 0; events.length < EVENT_TOTAL; i++) {
    const type: EngagementType =
      pool.DEMO > 0 ? "DEMO" : pool.EVENT > 0 ? "EVENT" : rest[i % rest.length]!;
    log(others[(i * 7) % others.length]!, type, anyDay(), true);
  }

  // A deal's last activity is never before an event logged against it (the engine reads it
  // the same way), then every deal is scored from its facts.
  const latest = new Map<string, number>();
  for (const e of events) {
    if (e.opportunity) {
      latest.set(e.opportunity, Math.max(latest.get(e.opportunity) ?? 0, e.occurredAt.getTime()));
    }
  }
  for (const o of opportunities) {
    const at = latest.get(o.name);
    if (at && at > o.lastActivityAt.getTime()) o.lastActivityAt = new Date(at);
  }
  scoreDemo(everyAccount, opportunities, events);

  // Contracts: 25 on active accounts; 6 end within the next 90 days.
  const statuses: ContractStatus[] = [
    ...repeat<ContractStatus>("ACTIVE", 15),
    ...repeat<ContractStatus>("SIGNED", 5),
    ...repeat<ContractStatus>("SENT", 3),
    ...repeat<ContractStatus>("DRAFT", 2),
  ];
  const contractAccounts = everyAccount.filter((a) => a.lifecycle === "ACTIVE").map((a) => a.name);
  const contracts: DemoContract[] = statuses.map((status, i) => {
    const account = contractAccounts[i % contractAccounts.length]!;
    const endsSoon = status === "ACTIVE" && i < 6;
    const endDate = endsSoon ? daysAhead(10 + i * 12) : daysAhead(rnd.int(150, 720));
    return {
      account,
      opportunity:
        opportunities.find((o) => o.account === account && o.stage === "CLOSED_WON")?.name ?? null,
      title: `${account} - Master Services Agreement`,
      status,
      annualValue: Math.round(rnd.int(120_000, 1_800_000) / 1000) * 1000 * 100,
      startDate: new Date(endDate.getTime() - 365 * DAY * (i % 2 ? 2 : 1)),
      endDate,
    };
  });

  return { accounts, contacts, opportunities, events, contracts };
}

const HISTORY_OPEN: Stage[] = ["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"];

/**
 * E17-02: the stage history a demo deal would have had, so the funnel has something to show.
 * It walks from Qualify to the deal's stage, the steps spread evenly from when it opened to when
 * it was won or last touched. A lost deal got as far as its name decides (always the same), and
 * every fifth deal that reached Propose went back to Discover once on the way.
 */
export function demoStageHistory(
  o: Pick<DemoOpportunity, "name" | "stage" | "createdAt" | "wonAt" | "lastActivityAt">,
): { fromStage: Stage | null; toStage: Stage; at: Date }[] {
  const seed = [...o.name].reduce((n, c) => n + c.charCodeAt(0), 0);
  let path: Stage[];
  if (o.stage === "CLOSED_WON") path = [...HISTORY_OPEN, "CLOSED_WON"];
  else if (o.stage === "CLOSED_LOST")
    path = [...HISTORY_OPEN.slice(0, 1 + (seed % 4)), "CLOSED_LOST"];
  else path = HISTORY_OPEN.slice(0, HISTORY_OPEN.indexOf(o.stage) + 1);
  const reachedPropose = path.includes("PROPOSE");
  if (reachedPropose && seed % 5 === 0) {
    const i = path.indexOf("PROPOSE");
    path = [...path.slice(0, i + 1), "DISCOVER", ...path.slice(i)];
  }
  const start = o.createdAt.getTime();
  const end = Math.max(start, (o.wonAt ?? o.lastActivityAt).getTime());
  const step = path.length > 1 ? (end - start) / (path.length - 1) : 0;
  return path.map((toStage, i) => ({
    fromStage: i === 0 ? null : path[i - 1]!,
    toStage,
    at: new Date(Math.round(start + step * i)),
  }));
}
