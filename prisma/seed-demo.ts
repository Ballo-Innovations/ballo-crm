import type {
  CommitteeRole,
  ContractStatus,
  EngagementType,
  Grade,
  Lifecycle,
  Sector,
  Stage,
  Stance,
  Tier,
} from "@prisma/client";

import { seedAccounts, seedUsers, type SeedAccount } from "./seed-data";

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

const SECTORS: Record<Sector, { count: number; tier1: number; names: string[] }> = {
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
const GRADE_BAND: Record<Grade, [number, number]> = {
  PLATINUM: [75, 95],
  GOLD: [55, 74],
  SILVER: [35, 54],
  BRONZE: [8, 34],
};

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
  for (const [sector, spec] of Object.entries(SECTORS) as [Sector, (typeof SECTORS)[Sector]][]) {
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

  // Contacts: three an account.
  const contacts: DemoContact[] = [];
  const contactsOf = new Map<string, number>();
  everyAccount.forEach((a, i) => {
    const domain = `${a.name.toLowerCase().replace(/[^a-z]+/g, "")}.example.zm`;
    contactsOf.set(a.name, 3);
    for (let k = 0; k < 3; k++) {
      const firstName = FIRST_NAMES[(i * 3 + k) % FIRST_NAMES.length]!;
      const lastName = SURNAMES[(i * 5 + k * 7) % SURNAMES.length]!;
      contacts.push({
        account: a.name,
        firstName,
        lastName,
        title: TITLES[(i + k) % TITLES.length]!,
        email: `${firstName}.${lastName}@${domain}`.toLowerCase(),
        phone: `+26097${String(1_000_000 + i * 3 + k).slice(-7)}`,
        influence: rnd.int(2, 5),
        stance: rnd.pick(["SUPPORTER", "NEUTRAL", "NEUTRAL", "SKEPTIC"] as const),
      });
    }
  });

  // Opportunities: 150 with the stage mix. Won and lost deals sit on different accounts, so the
  // DC-tour story below holds. The spec's worked example comes first.
  const stages = STAGE_MIX.flatMap(([s, n]) => repeat(s, n));
  const example = stages.indexOf("NEGOTIATE");
  stages.splice(example, 1);
  const order = rnd.shuffle(stages);
  const wonAccounts = everyAccount.slice(1, 11).map((a) => a.name);
  const lostAccounts = everyAccount.slice(11, 16).map((a) => a.name);
  const openAccounts = everyAccount.map((a) => a.name);
  const grades: Grade[] = [
    ...repeat<Grade>("PLATINUM", 8),
    ...repeat<Grade>("GOLD", 24),
    ...repeat<Grade>("SILVER", 55),
    ...repeat<Grade>("BRONZE", order.length - 87),
  ];
  const gradeOrder = rnd.shuffle(grades);

  const opportunities: DemoOpportunity[] = [];
  const add = (o: Omit<DemoOpportunity, "weightedValue">) =>
    opportunities.push({
      ...o,
      weightedValue: Math.round(
        o.amount * STAGE_PROBABILITY[o.stage] * (0.8 + (0.4 * o.score) / 100),
      ),
    });

  add({
    account: "Zambezi Commercial Bank",
    name: "Zambezi Commercial Bank - DRaaS",
    ownerEmail: ownerOf.get("Zambezi Commercial Bank")!,
    stage: "NEGOTIATE",
    amount: 1_200_000_00,
    closeDate: daysAhead(45),
    productCodes: ["DRAAS"],
    competitorPresent: false,
    budgetConfirmed: true,
    score: 58,
    grade: "GOLD",
    lastActivityAt: daysAgo(2),
    wonAt: null,
    lostReason: null,
    committee: [
      { contact: 0, role: "ECONOMIC_BUYER", engaged: true },
      { contact: 1, role: "CHAMPION", engaged: true },
    ],
  });

  let won = 0;
  let lost = 0;
  let stalePlatinum = 0;
  order.forEach((stage, i) => {
    const account =
      stage === "CLOSED_WON"
        ? wonAccounts[won++ % wonAccounts.length]!
        : stage === "CLOSED_LOST"
          ? lostAccounts[lost++ % lostAccounts.length]!
          : openAccounts[(i * 7) % openAccounts.length]!;
    const grade = gradeOrder[i]!;
    const [lo, hi] = GRADE_BAND[grade];
    const product = DEAL_PRODUCTS[i % DEAL_PRODUCTS.length]!;
    const stale = grade === "PLATINUM" && stage !== "CLOSED_WON" && stalePlatinum < 4;
    if (stale) stalePlatinum++;
    const amount = Math.round(rnd.int(40_000, 2_400_000) / 1000) * 1000 * 100;
    const wonDate = daysAgo(rnd.int(10, 170));
    const committee: DemoOpportunity["committee"] =
      grade === "PLATINUM"
        ? [
            { contact: 0, role: "ECONOMIC_BUYER", engaged: true },
            { contact: 1, role: "CHAMPION", engaged: true },
            { contact: 2, role: "TECHNICAL_BUYER", engaged: true },
          ]
        : grade === "GOLD"
          ? [
              { contact: 1, role: "CHAMPION", engaged: true },
              { contact: 2, role: "TECHNICAL_BUYER", engaged: rnd.next() > 0.5 },
            ]
          : grade === "SILVER"
            ? [{ contact: 2, role: "TECHNICAL_BUYER", engaged: rnd.next() > 0.5 }]
            : [];
    add({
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
      budgetConfirmed: grade === "PLATINUM",
      score: rnd.int(lo, hi),
      grade,
      lastActivityAt: stale ? daysAgo(rnd.int(35, 60)) : daysAgo(rnd.int(0, 25)),
      wonAt: stage === "CLOSED_WON" ? wonDate : null,
      lostReason: stage === "CLOSED_LOST" ? LOST_REASONS[lost % LOST_REASONS.length]! : null,
      committee,
    });
  });

  // Names stay unique: number repeats.
  const seen = new Map<string, number>();
  for (const o of opportunities) {
    const n = (seen.get(o.name) ?? 0) + 1;
    seen.set(o.name, n);
    if (n > 1) o.name = `${o.name} ${n}`;
  }

  // 40% budget confirmed and 15% with a competitor, deterministically.
  const budgetTarget = 60;
  for (const o of opportunities) {
    if (opportunities.filter((x) => x.budgetConfirmed).length >= budgetTarget) break;
    if (!o.budgetConfirmed && o.grade !== "BRONZE") o.budgetConfirmed = true;
  }
  for (const o of opportunities) {
    if (opportunities.filter((x) => x.budgetConfirmed).length >= budgetTarget) break;
    if (!o.budgetConfirmed) o.budgetConfirmed = true;
  }
  opportunities
    .filter((o) => o.grade !== "PLATINUM" && o.name !== "Zambezi Commercial Bank - DRaaS")
    .filter((_, i) => i % 6 === 3)
    .slice(0, 23)
    .forEach((o) => (o.competitorPresent = true));

  // Engagement: 600 over the last year. DC tours go to the accounts that won (and never to those
  // that lost), so tour attendees show the higher win rate.
  const types: EngagementType[] = [
    ...repeat<EngagementType>("DC_TOUR", 25),
    ...repeat<EngagementType>("DEMO", 60),
    ...repeat<EngagementType>("EVENT", 40),
  ];
  const rest: EngagementType[] = ["MEETING", "CALL", "EMAIL_IN", "EMAIL_OUT"];
  while (types.length < 600) types.push(rest[types.length % rest.length]!);
  const quietAccounts = everyAccount.map((a) => a.name).filter((n) => !lostAccounts.includes(n));
  const dealsOf = new Map<string, string[]>();
  for (const o of opportunities)
    dealsOf.set(o.account, [...(dealsOf.get(o.account) ?? []), o.name]);
  const TITLE: Record<string, string> = {
    DC_TOUR: "Data-centre tour",
    DEMO: "Product demo",
    EVENT: "Attended the Infratel tech breakfast",
    MEETING: "Account review meeting",
    CALL: "Follow-up call",
    EMAIL_IN: "Replied to the proposal email",
    EMAIL_OUT: "Sent pricing and next steps",
  };
  const events: DemoEvent[] = types.map((type, i) => {
    const account =
      type === "DC_TOUR"
        ? wonAccounts[i % wonAccounts.length]!
        : quietAccounts[(i * 11) % quietAccounts.length]!;
    const deals = dealsOf.get(account) ?? [];
    return {
      account,
      opportunity: deals.length && i % 2 === 0 ? deals[i % deals.length]! : null,
      contact: i % 3,
      type,
      title: `${TITLE[type]} - ${account}`,
      occurredAt: daysAgo(rnd.int(0, 364)),
    };
  });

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
