import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Lifecycle, Role, Sector, Tier } from "@prisma/client";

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

export type SeedProduct = { code: string; name: string; category: string; listPrice: number };

function loadJson<T>(name: string): T {
  const path = fileURLToPath(new URL(`./seed/${name}`, import.meta.url));
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function seedProducts(): SeedProduct[] {
  return loadJson<SeedProduct[]>("products.json");
}

type SampleAccount = {
  name: string;
  sector: Sector;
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
    "This agreement is made between **Infratel Corporation Limited** (\"Infratel\") and",
    "**{{accountName}}** of {{accountCity}} (\"the Customer\").",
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
