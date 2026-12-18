import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type {
  Grade,
  LeadChannel,
  LeadKind,
  LeadLawfulBasis,
  LeadStatus,
  Lifecycle,
  MessageDirection,
  Role,
  TaskKind,
  Tier,
} from "@prisma/client";

import type { SectorKey } from "../src/modules/sectors/types";

/**
 * Seed v0 data (E0-10): the 8 demo users, the product catalogue and 5 accounts.
 * Users follow docs/05-qa/03-demo-data-seed-spec.md. Accounts are fictional only.
 * Pure: no database access, so it is unit-tested (seed-data.test.ts).
 */

/** Demo only, per the seed spec. Never used outside local, dev and stage. */
export const DEMO_PASSWORD = "Compass!2026";

/** Reps sit in two teams so the "team only" view (src/lib/rbac.ts) shows on dev; others have none. */
export type SeedUser = { email: string; name: string; role: Role; teamId: string | null };

export function seedUsers(): SeedUser[] {
  return [
    { email: "admin@compass.zm", name: "Natasha Mwanza", role: "ADMIN", teamId: null },
    { email: "chanda@compass.zm", name: "Chanda Mwila", role: "MANAGER", teamId: null },
    { email: "mwaba@compass.zm", name: "Mwaba Lungu", role: "MANAGER", teamId: null },
    { email: "mutale@compass.zm", name: "Mutale Banda", role: "REP", teamId: "Lusaka" },
    { email: "bwalya@compass.zm", name: "Bwalya Phiri", role: "REP", teamId: "Lusaka" },
    { email: "nkandu@compass.zm", name: "Nkandu Tembo", role: "REP", teamId: "Copperbelt" },
    { email: "lombe@compass.zm", name: "Lombe Zulu", role: "REP", teamId: "Copperbelt" },
    { email: "thandiwe@compass.zm", name: "Thandiwe Sakala", role: "MARKETING", teamId: null },
    { email: "legal@compass.zm", name: "Grace Chileshe", role: "LEGAL", teamId: null },
  ];
}

/**
 * The demo team tree (E18-02): Lusaka and Copperbelt sit under Sales Zambia, which has no
 * manager, so Chanda keeps the whole view. Mwaba manages Copperbelt, so signing in as Mwaba shows
 * a manager bounded by their reporting line. Users' `teamId` above names these teams.
 */
export type SeedTeam = { name: string; parent: string | null; managerEmail: string | null };

export function seedTeams(): SeedTeam[] {
  return [
    { name: "Sales Zambia", parent: null, managerEmail: null },
    { name: "Lusaka", parent: "Sales Zambia", managerEmail: null },
    { name: "Copperbelt", parent: "Sales Zambia", managerEmail: "mwaba@compass.zm" },
  ];
}

/**
 * The demo admin is also a platform admin (E12-14), so the console can be opened on local, dev
 * and stage straight after a seed. Never on prod: there the first platform admin is named by
 * hand (`platformAdminEmailArg`).
 */
export const DEMO_PLATFORM_ADMIN = "admin@compass.zm";

export function seedsDemoPlatformAdmin(appEnv: string | undefined): boolean {
  return appEnv !== "prod";
}

/**
 * The email given to `pnpm db:seed --platform-admin=<email>` (or `--platform-admin <email>`),
 * lower-cased; null when the flag is absent. Throws when the flag has no usable email, so a
 * typo never silently seeds instead.
 */
export function platformAdminEmailArg(argv: readonly string[]): string | null {
  const FLAG = "--platform-admin";
  const index = argv.findIndex((arg) => arg === FLAG || arg.startsWith(`${FLAG}=`));
  if (index === -1) return null;
  const arg = argv[index]!;
  const value = (arg === FLAG ? (argv[index + 1] ?? "") : arg.slice(FLAG.length + 1))
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new Error("Use --platform-admin=<email> with the email of an existing user.");
  }
  return value;
}

export type SeedProduct = { code: string; name: string; category: string; listPrice: number };

function loadJson<T>(name: string): T {
  const path = fileURLToPath(new URL(`./seed/${name}`, import.meta.url));
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function seedProducts(): SeedProduct[] {
  return loadJson<SeedProduct[]>("products.json");
}

/** E15-02: a full, fictional product sheet for every seeded product. */
export type SeedSheet = {
  code: string;
  summary: string;
  audience: string;
  benefits: string[];
  specs: { name: string; value: string }[];
  sla: string;
  prerequisites: string;
  availability: string;
  faqs: { question: string; answer: string }[];
};

export function seedSheets(): SeedSheet[] {
  return loadJson<SeedSheet[]>("product-sheets.json");
}

/** E15-07: fictional competitors with their battlecards. */
export type SeedCompetitor = {
  name: string;
  strengths: string;
  weaknesses: string;
  positioning: string;
  questions: string;
};

export function seedCompetitors(): SeedCompetitor[] {
  return [
    {
      name: "Kafue Wireless",
      strengths: "Low monthly price on wireless links.\nQuick to install outside Lusaka.",
      weaknesses: "Shared wireless capacity slows at peak hours.\nNo on-site support after hours.",
      positioning:
        "Lead with the uncontended fibre line and the four-hour fix time. Show the cost of an hour of downtime against the price gap.",
      questions:
        "What happens to your branches when the link slows at month end?\nWho fixes it at 22:00 on a Saturday?",
    },
    {
      name: "Zambezi Datacom",
      strengths: "Large footprint along the line of rail.\nBundles voice and data in one bill.",
      weaknesses:
        "Long lead times for new sites.\nColocation is in a single building with no second site.",
      positioning:
        "Offer the tour of both data-centre halls and the disaster recovery pairing. Quote the install date in writing.",
      questions:
        "How long did your last new site take to go live?\nWhere do your backups go if the building is out?",
    },
    {
      name: "Copperbelt Cloud",
      strengths: "Cheap storage per terabyte.\nStrong with mining companies on the Copperbelt.",
      weaknesses: "No local support team in Lusaka.\nData is held outside Zambia.",
      positioning:
        "Stress data held in-country and the local engineers. Pair backup with the dedicated line for a single support desk.",
      questions:
        "Does your regulator need the data kept in Zambia?\nWho do you call when a restore fails?",
    },
  ];
}

/** E15-08: fictional starter objections and discovery guides for the seeded products. */
export type SeedPlaybook = {
  /// A standard stage key (E12-17): the demo organisation keeps the standard stages.
  guides: { productCode: string; stageKey: string; questions: string[] }[];
  objections: {
    text: string;
    answer: string;
    productCode: string | null;
    sector: SectorKey | null;
  }[];
};

export function seedPlaybook(): SeedPlaybook {
  return loadJson<SeedPlaybook>("playbook.json");
}

/** One of the demo organisation's recommendation rules (E12-20), as `RecommendationRule` stores it. */
export type SeedRule = {
  number: number;
  has: string[];
  hasCategory: string | null;
  sectors: string[];
  minSites: number | null;
  peerAdoptionAbove: number | null;
  recommend: string;
  probability: number;
  reason: string;
};

type JsonRule = {
  id: number;
  has?: string[];
  hasCategory?: string;
  sectors?: string[];
  minSites?: number;
  peerAdoptionAbove?: number;
  recommend: string;
  p: number;
  reason: string;
};

/**
 * The demo organisation's rules: the spec's six (prisma/seed/recommendation-rules.json, which a
 * unit test holds equal to the engine's default set). The seed ships without src/, so it reads
 * the JSON copy rather than the code.
 */
export function seedRecommendationRules(): SeedRule[] {
  return loadJson<{ rules: JsonRule[] }>("recommendation-rules.json").rules.map((r) => ({
    number: r.id,
    has: r.has ?? [],
    hasCategory: r.hasCategory ?? null,
    sectors: r.sectors ?? [],
    minSites: r.minSites ?? null,
    peerAdoptionAbove: r.peerAdoptionAbove ?? null,
    recommend: r.recommend,
    probability: r.p,
    reason: r.reason,
  }));
}

type SampleAccount = {
  name: string;
  sector: SectorKey;
  tier: Tier;
  lifecycle: Lifecycle;
  sites: number;
  city: string;
  subscriptions: string[];
};

export type SeedAccount = SampleAccount & { ownerEmail: string };

/** Fictional accounts from accounts-sample.json (the sample also names real organisations; skip those). */
const V0_ACCOUNTS = [
  "Zambezi Commercial Bank",
  "Konkola Copper Resources",
  "ZedMobile",
  "MegaMart Zambia",
  "SolarZed",
];

export function seedAccounts(): SeedAccount[] {
  const reps = seedUsers().filter((user) => user.role === "REP");
  const sample = loadJson<SampleAccount[]>("accounts-sample.json");
  return V0_ACCOUNTS.map((name, index) => {
    const account = sample.find((entry) => entry.name === name);
    if (!account) throw new Error(`accounts-sample.json has no account named ${name}`);
    return { ...account, ownerEmail: reps[index % reps.length].email };
  });
}

/** The three contract templates (E7-01): markdown bodies with {{mergeFields}}. */
export type SeedContractTemplate = { name: string; body: string };

export const MSA_TEMPLATE = "Master Services Agreement";

export function seedContractTemplates(): SeedContractTemplate[] {
  const parties = [
    'This agreement is made between **Infratel Corporation Limited** ("Infratel") and',
    '**{{accountName}}** of {{accountCity}} ("the Customer").',
  ].join("\n");
  const signatures = [
    "## Signatures",
    "",
    "Signed for the Customer by {{customerSignatory}}, {{customerTitle}}, and for Infratel by its",
    "authorised signatory. Signatures follow on the last page.",
  ].join("\n");
  return [
    {
      name: MSA_TEMPLATE,
      body: [
        "# Master Services Agreement",
        "",
        parties,
        "",
        "## 1. Services",
        "",
        "Infratel will provide the following services to the Customer: {{services}}.",
        "",
        "## 2. Term",
        "",
        "This agreement starts on {{startDate}} and ends on {{endDate}}. It renews for a further",
        "{{termMonths}} months unless either party gives 90 days' written notice before the end date.",
        "",
        "## 3. Fees and payment",
        "",
        "- Annual fee: {{annualValue}}, exclusive of VAT.",
        "- Payment terms: {{paymentTerms}}.",
        "- Fees are reviewed once a year, on the anniversary of the start date.",
        "",
        "## 4. Confidentiality and data protection",
        "",
        "Each party keeps the other's confidential information private and processes personal data",
        "in line with the Data Protection Act No. 3 of 2021 of Zambia.",
        "",
        "## 5. Governing law",
        "",
        "This agreement is governed by the laws of the Republic of Zambia.",
        "",
        signatures,
      ].join("\n"),
    },
    {
      name: "Service Level Agreement",
      body: [
        "# Service Level Agreement",
        "",
        parties,
        "",
        "This service level agreement applies to {{services}} from {{startDate}} to {{endDate}}.",
        "",
        "## 1. Availability",
        "",
        "Infratel commits to {{uptime}} monthly availability for each service, measured at the",
        "Infratel network edge, excluding planned maintenance announced 5 working days ahead.",
        "",
        "## 2. Support and response",
        "",
        "- Support desk: 24 hours a day, 7 days a week.",
        "- Response to a priority 1 fault: within {{responseHours}} hours.",
        "- Status updates every 2 hours until the fault is resolved.",
        "",
        "## 3. Service credits",
        "",
        "If availability falls below the commitment in a month, the Customer receives a credit of 5%",
        "of that month's fee for each 0.1% below it, capped at 30% of the annual fee of {{annualValue}}.",
        "",
        signatures,
      ].join("\n"),
    },
    {
      name: "Order Form",
      body: [
        "# Order Form",
        "",
        parties,
        "",
        "## Order",
        "",
        "- Customer: {{accountName}} ({{sector}})",
        "- Services ordered: {{services}}",
        "- Start date: {{startDate}}",
        "- End date: {{endDate}}",
        "- Annual value: {{annualValue}}, exclusive of VAT",
        "- Payment terms: {{paymentTerms}}",
        "",
        "This order is placed under the Master Services Agreement between the parties. Where they",
        "differ, this order form applies to the services it lists.",
        "",
        signatures,
      ].join("\n"),
    },
  ];
}

export type SeedLead = {
  /** Stable key so a second seed run updates the lead instead of adding another. */
  channelRef: string;
  channel: LeadChannel;
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: SectorKey;
  source: string | null;
  status: LeadStatus;
  ownerEmail: string | null;
  notes: string | null;
  /** Days before the seed date the lead came in. */
  ageDays: number;
};

/** Open demo leads for the Leads page (fictional companies, none of them an account yet). */
export function seedLeads(): SeedLead[] {
  const lead = (
    n: number,
    company: string,
    contactName: string,
    sector: SectorKey,
    status: LeadStatus,
    channel: LeadChannel,
    ownerEmail: string | null,
    ageDays: number,
    source: string | null = null,
    notes: string | null = null,
  ): SeedLead => {
    const domain = company.toLowerCase().replace(/[^a-z]+/g, "") + ".example";
    return {
      channelRef: `demo-lead-${n}`,
      channel,
      company,
      contactName,
      email: `${contactName.split(" ")[0]!.toLowerCase()}@${domain}`,
      phone: `+260 97 ${String(1000000 + n * 7919)
        .slice(-7)
        .replace(/(\d{3})(\d{4})/, "$1 $2")}`,
      sector,
      source,
      status,
      ownerEmail,
      notes,
      ageDays,
    };
  };
  return [
    lead(
      1,
      "Mulungushi Agro Processors",
      "Chipo Mwale",
      "RETAIL",
      "NEW",
      "WEB_FORM",
      null,
      0,
      "Website",
      "Asked about colocation for their ERP.",
    ),
    lead(
      2,
      "Kasama Water Board",
      "Joseph Lungu",
      "GOVERNMENT",
      "NEW",
      "EMAIL",
      null,
      1,
      "Inbound email",
    ),
    lead(
      3,
      "Luangwa Microfinance",
      "Ruth Banda",
      "BANKING",
      "CONTACTED",
      "MANUAL",
      "mutale@compass.zm",
      3,
      "Referral",
      "Wants a DR site quote.",
    ),
    lead(
      4,
      "Chingola Smelting Services",
      "Peter Chanda",
      "MINING",
      "QUALIFIED",
      "MANUAL",
      "nkandu@compass.zm",
      6,
      "Mining Indaba",
    ),
    lead(
      5,
      "Lusaka Teaching Hospital Trust",
      "Mercy Phiri",
      "EDUCATION_HEALTH",
      "CONTACTED",
      "WEB_FORM",
      "bwalya@compass.zm",
      4,
      "Website",
    ),
    lead(
      6,
      "Kafue Gorge Renewables",
      "Daniel Mumba",
      "ENERGY",
      "NEW",
      "SMS",
      null,
      2,
      "SMS shortcode",
    ),
    lead(
      7,
      "Northern Savings Cooperative",
      "Agnes Tembo",
      "BANKING",
      "QUALIFIED",
      "MANUAL",
      "mutale@compass.zm",
      9,
      "Partner",
    ),
    lead(
      8,
      "Solwezi Logistics Hub",
      "Brian Kaunda",
      "RETAIL",
      "CONTACTED",
      "API",
      "lombe@compass.zm",
      5,
      "Partner portal",
    ),
    lead(
      9,
      "Zambezi Relief Network",
      "Grace Musonda",
      "NGO",
      "NEW",
      "WEB_FORM",
      null,
      0,
      "Website",
      "NGO pricing question.",
    ),
    lead(
      10,
      "Kitwe Polytechnic",
      "Moses Zulu",
      "EDUCATION_HEALTH",
      "DISQUALIFIED",
      "MANUAL",
      "lombe@compass.zm",
      21,
      "Cold call",
      "No budget this year.",
    ),
    lead(
      11,
      "Copperbelt Fibre Mesh",
      "Esther Mulenga",
      "TELECOMS",
      "QUALIFIED",
      "EMAIL",
      "nkandu@compass.zm",
      12,
      "Inbound email",
    ),
    lead(
      12,
      "Livingstone Tourism Board",
      "Patrick Sakala",
      "GOVERNMENT",
      "CONTACTED",
      "MANUAL",
      "bwalya@compass.zm",
      8,
      "Event",
    ),
  ];
}

/** What the demo organisation sells, to whom and where (E13-45): the lead engine searches by it. */
export type SeedLeadProfile = {
  products: string[];
  /** Keys of the organisation's sectors (SectorOption, E12-15). */
  sectors: string[];
  sizeBands: string[];
  buyerRoles: string[];
  countries: string[];
  regions: string[];
  towns: string[];
  signals: string[];
  searchPhrases: string[];
  keywords: string[];
  excludedSectors: string[];
  competitors: string[];
  partners: string[];
  exampleCustomers: string[];
  origin: string;
};

/**
 * Luangwa Networks' lead profile: connectivity, towers, fibre and data centre, for banks, mines,
 * government and large companies across Zambian towns. Competitors, partners and customers are
 * fictional, like the rest of the demo.
 */
export function seedLeadProfile(): SeedLeadProfile {
  return {
    products: ["FIB", "MPLS", "COLO", "CLOUD", "DRAAS", "BACKUP", "MSEC", "VOICE"],
    sectors: ["BANKING", "MINING", "GOVERNMENT", "TELECOMS", "ENERGY", "EDUCATION_HEALTH"],
    sizeBands: ["50-249", "250-999", "1000+"],
    buyerRoles: [
      "Chief Information Officer",
      "IT Manager",
      "Head of Infrastructure",
      "Procurement Manager",
      "Network Engineer",
    ],
    countries: ["Zambia"],
    regions: ["Lusaka", "Copperbelt", "Central", "Southern", "North-Western", "Eastern"],
    towns: [
      "Lusaka",
      "Ndola",
      "Kitwe",
      "Chingola",
      "Solwezi",
      "Kabwe",
      "Livingstone",
      "Chipata",
      "Mufulira",
      "Kasama",
    ],
    signals: [
      "new branch opening",
      "tower rollout",
      "new mine site",
      "data centre tender",
      "fibre expansion",
      "ICT tender",
      "cloud migration",
    ],
    searchPhrases: [
      "dedicated fibre internet",
      "tower site lease",
      "data centre colocation",
      "MPLS wide area network",
      "disaster recovery as a service",
      "connectivity tender Zambia",
    ],
    keywords: ["fibre", "towers", "connectivity", "data centre", "colocation", "SD-WAN"],
    excludedSectors: ["RETAIL"],
    competitors: ["Kafue Link Telecom", "Zambezi Fibre Works"],
    partners: ["Mukuba Tower Builders"],
    exampleCustomers: ["Zambezi Commercial Bank", "Copperbelt Smelting Co"],
    origin: "MANUAL",
  };
}

export type SeedSuggestedLead = {
  /** Stable key, so a second seed run leaves the lead (and what a reviewer did to it) alone. */
  channelRef: string;
  channel: LeadChannel;
  sourceKey: string;
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: SectorKey | null;
  status: Extract<LeadStatus, "SUGGESTED" | "REJECTED">;
  kind: LeadKind;
  confidence: number;
  fitScore: number;
  grade: Grade;
  lawfulBasis: LeadLawfulBasis;
  ownerEmail: string | null;
  rejectedReason: string | null;
  ageDays: number;
  evidence: { url: string | null; title: string | null; snippet: string; kind: string }[];
  messages: { direction: MessageDirection; body: string; minutesAfter: number }[];
  /** Enriched fields with where each came from (lead engine spec section 9). */
  enrichment: Record<string, { value: string; url: string | null; quote: string | null }>;
};

/**
 * The review queue on /leads (E13-08): suggestions from nine lead sources waiting for a person,
 * with the evidence that made each one, and three already turned down. Fictional organisations
 * and example.zm addresses only (E10-08).
 */
export function seedSuggestedLeads(): SeedSuggestedLead[] {
  const base = {
    email: null,
    phone: null,
    kind: "NEW_BUSINESS" as const,
    lawfulBasis: "PUBLIC_BUSINESS_LISTING" as const,
    ownerEmail: null,
    rejectedReason: null,
    messages: [],
    enrichment: {},
    status: "SUGGESTED" as const,
  };
  return [
    {
      ...base,
      channelRef: "demo-suggested-1",
      channel: "TENDER",
      sourceKey: "tenders",
      company: "Kafue Basin Water Trust",
      contactName: "Procurement Office",
      sector: "GOVERNMENT",
      confidence: 75,
      fitScore: 46,
      grade: "SILVER",
      ageDays: 0,
      evidence: [
        {
          url: "https://tenders.example.zm/notices/kbwt-2026-114",
          title: "KBWT/2026/114: Wide area network for six pumping stations",
          snippet:
            "The Trust invites sealed bids for the supply, installation and support of a wide area network linking six pumping stations to the Kafue head office.",
          kind: "NOTICE",
        },
        {
          url: "https://tenders.example.zm/notices/kbwt-2026-114/addendum-1",
          title: "Addendum 1: closing date moved",
          snippet: "The closing date for KBWT/2026/114 is moved to 19 January 2027 at 10:00 hours.",
          kind: "NOTICE",
        },
      ],
      enrichment: {
        website: {
          value: "kafuebasinwater.example.zm",
          url: "https://tenders.example.zm/notices/kbwt-2026-114",
          quote: "Enquiries: kafuebasinwater.example.zm",
        },
      },
    },
    {
      ...base,
      channelRef: "demo-suggested-2",
      channel: "NEWS",
      sourceKey: "news",
      company: "Solwezi Copper Logistics",
      contactName: "Mwila Kasonde",
      sector: "MINING",
      confidence: 64,
      fitScore: 72,
      grade: "GOLD",
      ageDays: 1,
      evidence: [
        {
          url: "https://news.example.zm/business/solwezi-dry-port-opens",
          title: "New dry port to open outside Solwezi next quarter",
          snippet:
            "Solwezi Copper Logistics says the new dry port will need connectivity for customs systems and 24-hour camera monitoring before it opens in March.",
          kind: "ARTICLE",
        },
      ],
      enrichment: {
        town: {
          value: "Solwezi",
          url: "https://news.example.zm/business/solwezi-dry-port-opens",
          quote: "the new dry port outside Solwezi",
        },
        employeeCount: {
          value: "180",
          url: "https://solwezicopperlogistics.example.zm/about",
          quote: "our team of 180 drivers, clerks and engineers",
        },
      },
    },
    {
      ...base,
      channelRef: "demo-suggested-3",
      channel: "WEB",
      sourceKey: "prospecting",
      company: "Chingola Cold Storage",
      contactName: "Esther Mumba",
      email: "esther@chingolacold.example.zm",
      sector: "RETAIL",
      confidence: 58,
      fitScore: 61,
      grade: "GOLD",
      ageDays: 2,
      ownerEmail: "nkandu@compass.zm",
      evidence: [
        {
          url: "https://chingolacold.example.zm/expansion",
          title: "Our second warehouse",
          snippet:
            "Our second cold store in Chingola opens in February, with room for 2,000 pallets and a new stock system shared with our Kitwe site.",
          kind: "PAGE",
        },
      ],
      enrichment: {
        sector: {
          value: "Retail",
          url: "https://chingolacold.example.zm/about",
          quote: "cold storage and distribution for supermarkets",
        },
      },
    },
    {
      ...base,
      channelRef: "demo-suggested-4",
      channel: "REGISTRY",
      sourceKey: "regulator",
      company: "Mazabuka Rural Broadband",
      contactName: "Licensing Desk",
      sector: "TELECOMS",
      confidence: 52,
      fitScore: 38,
      grade: "BRONZE",
      ageDays: 3,
      evidence: [
        {
          url: "https://regulator.example.zm/licences/2026/isp-0412",
          title: "Internet service licence granted: ISP/0412",
          snippet:
            "Mazabuka Rural Broadband Limited is granted an internet service licence for Southern Province, valid for ten years.",
          kind: "NOTICE",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-suggested-5",
      channel: "SIGNAL",
      sourceKey: "job-postings",
      company: "Ndola Lakeside Clinic",
      contactName: "Human Resources",
      sector: "EDUCATION_HEALTH",
      confidence: 47,
      fitScore: 55,
      grade: "SILVER",
      ageDays: 4,
      evidence: [
        {
          url: "https://jobs.example.zm/listing/ndola-lakeside-it-officer",
          title: "IT Officer, Ndola Lakeside Clinic",
          snippet:
            "The IT Officer will lead the move of our patient records to a hosted system and manage the link between our two sites.",
          kind: "POST",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-suggested-6",
      channel: "WHATSAPP",
      sourceKey: "whatsapp",
      company: "Chipata Agro Traders",
      contactName: "Daniel Phiri",
      phone: "+260977412233",
      sector: "RETAIL",
      confidence: 60,
      fitScore: 49,
      grade: "SILVER",
      lawfulBasis: "ASKED_US",
      ageDays: 0,
      evidence: [
        {
          url: null,
          title: "WhatsApp message",
          snippet:
            "Hello, do you have fibre in Chipata? We need internet for our depot and two shops.",
          kind: "MESSAGE",
        },
      ],
      messages: [
        {
          direction: "IN",
          body: "Hello, do you have fibre in Chipata? We need internet for our depot and two shops.",
          minutesAfter: 0,
        },
        {
          direction: "OUT",
          body: "Thank you for your message. Which company is this for, and where is the depot?",
          minutesAfter: 1,
        },
        {
          direction: "IN",
          body: "Chipata Agro Traders, on the Great East Road near the market.",
          minutesAfter: 6,
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-suggested-7",
      channel: "FACEBOOK",
      sourceKey: "meta-comments",
      company: "Mongu Rice Millers",
      contactName: "Inonge Mwiya",
      sector: null,
      confidence: 41,
      fitScore: 33,
      grade: "BRONZE",
      lawfulBasis: "ASKED_US",
      ageDays: 1,
      ownerEmail: "mutale@compass.zm",
      evidence: [
        {
          url: "https://facebook.example.zm/posts/2026-11-28-fibre-launch?comment=8812",
          title: "Comment on our fibre launch post",
          snippet: "How much is a business line in Mongu? We are at the mill near the harbour.",
          kind: "POST",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-suggested-8",
      channel: "X",
      sourceKey: "x",
      company: "Livingstone Adventure Lodges",
      contactName: "@lsadventurelodges",
      sector: null,
      confidence: 35,
      fitScore: 42,
      grade: "SILVER",
      lawfulBasis: "ASKED_US",
      ageDays: 2,
      evidence: [
        {
          url: "https://x.example.zm/lsadventurelodges/status/1862",
          title: "Post mentioning us",
          snippet:
            "Guests keep asking for better wifi at our river camps. Who can do a proper link out here? Tagging the big networks.",
          kind: "POST",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-suggested-9",
      channel: "WEB",
      sourceKey: "lookalikes",
      company: "Kabwe Mining Supplies",
      contactName: "Joseph Chanda",
      sector: "MINING",
      confidence: 55,
      fitScore: 77,
      grade: "GOLD",
      ageDays: 5,
      evidence: [
        {
          url: "https://kabwemining.example.zm/branches",
          title: "Branches",
          snippet:
            "Branches in Kabwe, Kapiri Mposhi and Mkushi, serving mines across Central Province with spares and safety gear.",
          kind: "PAGE",
        },
        {
          url: null,
          title: "Why it looks like your customers",
          snippet:
            "Like two of your Mining accounts: three branches in Central Province, 100 to 250 staff.",
          kind: "RECOMMENDATION",
        },
      ],
      enrichment: {
        employeeCount: {
          value: "140",
          url: "https://kabwemining.example.zm/about",
          quote: "140 people across three branches",
        },
      },
    },
    {
      ...base,
      channelRef: "demo-suggested-10",
      channel: "SIGNAL",
      sourceKey: "watched-pages",
      company: "Petauke Grain Depot",
      contactName: "Operations",
      sector: null,
      confidence: 44,
      fitScore: 29,
      grade: "BRONZE",
      ageDays: 6,
      evidence: [
        {
          url: "https://petaukegrain.example.zm/news",
          title: "Page changed: News",
          snippet:
            "We are adding a weighbridge office and need it connected to head office by May.",
          kind: "PAGE",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-rejected-1",
      channel: "WEB",
      sourceKey: "prospecting",
      company: "Siavonga Fishing Cooperative",
      contactName: "Secretary",
      sector: null,
      status: "REJECTED",
      rejectedReason: "Too small",
      confidence: 30,
      fitScore: 18,
      grade: "BRONZE",
      ageDays: 9,
      evidence: [
        {
          url: "https://siavongafish.example.zm",
          title: "Home",
          snippet: "A cooperative of twelve fishing families on the lake shore.",
          kind: "PAGE",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-rejected-2",
      channel: "NEWS",
      sourceKey: "news",
      company: "Lusaka Metro Bus Company",
      contactName: "Communications",
      sector: "GOVERNMENT",
      status: "REJECTED",
      rejectedReason: "Not a real enquiry",
      confidence: 38,
      fitScore: 35,
      grade: "BRONZE",
      ageDays: 12,
      evidence: [
        {
          url: "https://news.example.zm/city/bus-timetable-change",
          title: "Bus timetable changes from Monday",
          snippet: "Routes 4 and 7 will run every 20 minutes from Monday.",
          kind: "ARTICLE",
        },
      ],
    },
    {
      ...base,
      channelRef: "demo-rejected-3",
      channel: "REGISTRY",
      sourceKey: "registry",
      company: "Kasempa Timber Works",
      contactName: "Directors",
      sector: null,
      status: "REJECTED",
      rejectedReason: "Outside the area we serve",
      confidence: 45,
      fitScore: 22,
      grade: "BRONZE",
      ageDays: 15,
      evidence: [
        {
          url: "https://registry.example.zm/companies/120045871",
          title: "Company registered: Kasempa Timber Works Limited",
          snippet:
            "Kasempa Timber Works Limited, registered office Kasempa, North-Western Province.",
          kind: "NOTICE",
        },
      ],
    },
  ];
}

export type SeedTask = {
  /** Stable, so a rerun finds the task again: its id is `seed_task_<key>`. */
  key: string;
  ownerEmail: string;
  /** The record it is for: one of the owner's own open deals, leads or accounts, by name. */
  on: "deal" | "lead" | "account";
  pick: number;
  kind: TaskKind;
  title: string;
  /** Days from the seed date (below 0 is overdue) and the Lusaka time it is due. */
  day: number;
  time: string;
  /** When it was ticked off: days from the seed date and the Lusaka time. */
  done?: { day: number; time: string };
  /** A rule or a sequence step added it, not a person. */
  source?: "AUTOMATION" | "SEQUENCE";
  note?: string;
};

/**
 * Demo tasks for the Tasks page (E14-02): the demo admin's own day, with something overdue,
 * due today, tomorrow, later and done, and a few for the team so Everyone's tasks has people
 * in it. Every kind of task, and tasks a rule and a sequence added.
 */
export function seedTasks(): SeedTask[] {
  const admin = "admin@compass.zm";
  const task = (
    key: string,
    ownerEmail: string,
    on: SeedTask["on"],
    pick: number,
    kind: TaskKind,
    title: string,
    day: number,
    time: string,
    more: Pick<SeedTask, "done" | "source" | "note"> = {},
  ): SeedTask => ({ key, ownerEmail, on, pick, kind, title, day, time, ...more });
  return [
    task("01", admin, "deal", 0, "CALL", "Call about the site survey", -2, "10:00"),
    task("02", admin, "account", 1, "EMAIL", "Send the renewal quote", -1, "15:30", {
      source: "AUTOMATION",
      note: 'Added by the rule "Renewal quote follow-up". The price list is on the account.',
    }),
    task("03", admin, "lead", 0, "CALL", "Follow up on the colocation enquiry", 0, "09:30"),
    task("04", admin, "deal", 1, "MEETING", "Network design review", 0, "14:00", {
      note: "Video call: https://meet.example.com/luangwa-design-review",
    }),
    task("05", admin, "lead", 1, "MESSAGE", "Share the fibre coverage map", 0, "16:30", {
      source: "SEQUENCE",
    }),
    task("06", admin, "deal", 2, "TODO", "Prepare the proposal pack", 1, "09:00"),
    task("07", admin, "account", 0, "CALL", "Check in after the cut-over", 1, "11:00"),
    task("08", admin, "deal", 3, "EMAIL", "Send the SLA draft for review", 3, "10:00"),
    task("09", admin, "account", 2, "MEETING", "Quarterly business review", 9, "10:00"),
    task("10", admin, "lead", 2, "TODO", "Qualify budget and timing", -1, "09:00", {
      done: { day: 0, time: "08:15" },
    }),
    task("11", admin, "deal", 4, "CALL", "Confirm who signs off", -3, "11:00", {
      done: { day: -2, time: "16:40" },
    }),
    task(
      "12",
      "mutale@compass.zm",
      "deal",
      0,
      "CALL",
      "Call the IT manager about the upgrade",
      -1,
      "10:30",
    ),
    task("13", "mutale@compass.zm", "lead", 0, "EMAIL", "Email the bandwidth options", 0, "12:00", {
      source: "AUTOMATION",
      note: 'Added by the rule "New enquiry follow-up".',
    }),
    task(
      "14",
      "mutale@compass.zm",
      "account",
      0,
      "MEETING",
      "Site visit at the server room",
      2,
      "09:30",
    ),
    task("15", "chanda@compass.zm", "deal", 5, "TODO", "Review the discount request", 0, "15:00"),
    task(
      "16",
      "bwalya@compass.zm",
      "deal",
      0,
      "CALL",
      "Introduce the managed Wi-Fi offer",
      1,
      "10:00",
    ),
    task(
      "17",
      "nkandu@compass.zm",
      "lead",
      0,
      "MESSAGE",
      "Send the visit times on WhatsApp",
      0,
      "11:30",
    ),
  ];
}
