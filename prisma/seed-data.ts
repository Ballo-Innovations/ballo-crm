import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { LeadChannel, LeadStatus, Lifecycle, Role, Stage, Tier } from "@prisma/client";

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
    { email: "mutale@compass.zm", name: "Mutale Banda", role: "REP", teamId: "lusaka" },
    { email: "bwalya@compass.zm", name: "Bwalya Phiri", role: "REP", teamId: "lusaka" },
    { email: "nkandu@compass.zm", name: "Nkandu Tembo", role: "REP", teamId: "copperbelt" },
    { email: "lombe@compass.zm", name: "Lombe Zulu", role: "REP", teamId: "copperbelt" },
    { email: "thandiwe@compass.zm", name: "Thandiwe Sakala", role: "MARKETING", teamId: null },
    { email: "legal@compass.zm", name: "Grace Chileshe", role: "LEGAL", teamId: null },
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
  guides: { productCode: string; stageKey: Stage; questions: string[] }[];
  objections: { text: string; answer: string; productCode: string | null; sector: SectorKey | null }[];
};

export function seedPlaybook(): SeedPlaybook {
  return loadJson<SeedPlaybook>("playbook.json");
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
