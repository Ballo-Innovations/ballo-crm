import type { Plan } from "@prisma/client";

import { formatZMW } from "./money";

/**
 * Plans and their limits (ADR-005). One table drives the pricing page, the seat limit when
 * inviting people and the two feature gates. Pure and client-safe: only the `Plan` type comes
 * from Prisma. Prices are integer ngwee per user per month (ADR-003); change them here only.
 */

/** Days a new organisation can use the product before it needs a paid plan. No card needed. */
export const TRIAL_DAYS = 14;

/** What a plan can switch on. `ai` = wording by Brutus; `api` = API keys and webhooks. */
export type PlanFeature = "ai" | "api";

export type PlanDef = {
  name: string;
  /** One line under the plan name. */
  summary: string;
  /** Ngwee per user per month; null = priced on request. */
  pricePerSeat: number | null;
  /** Most active members allowed; null = no limit. */
  seats: number | null;
  /** Most custom fields across all record types (E18-03); null = no limit. */
  customFields: number | null;
  /** Most record types of its own an organisation may define (E22-01); null = no limit. */
  recordTypes: number | null;
  /** Most pipelines an organisation may run, the main one included (E22-05); null = no limit. */
  pipelines: number | null;
  features: Record<PlanFeature, boolean>;
  recommended: boolean;
  /** The bullet list on the plan card. */
  highlights: string[];
  cta: string;
  href: string;
};

export const PLANS: Record<Plan, PlanDef> = {
  STARTER: {
    name: "Starter",
    summary: "The core CRM for a small sales team.",
    pricePerSeat: 45_000,
    seats: 5,
    customFields: 10,
    recordTypes: 3,
    pipelines: 2,
    features: { ai: false, api: false },
    recommended: false,
    highlights: [
      "Up to 5 users",
      "Pipeline, leads, accounts and contacts",
      "Deal scores, grades and forecast",
      "Cross-sell recommendations",
      "Contracts and engagement log",
      "Dashboards",
    ],
    cta: "Get started",
    href: "/signup?plan=starter",
  },
  GROWTH: {
    name: "Growth",
    summary: "AI explanations and integrations for a growing team.",
    pricePerSeat: 95_000,
    seats: 25,
    customFields: 50,
    recordTypes: 15,
    pipelines: 10,
    features: { ai: true, api: true },
    recommended: true,
    highlights: [
      "Up to 25 users",
      "Everything in Starter",
      "Scores and recommendations explained by Brutus AI",
      "API keys and webhooks",
    ],
    cta: "Get started",
    href: "/signup?plan=growth",
  },
  ENTERPRISE: {
    name: "Enterprise",
    summary: "For larger teams that want us alongside them.",
    pricePerSeat: null,
    seats: null,
    customFields: null,
    recordTypes: null,
    pipelines: null,
    features: { ai: true, api: true },
    recommended: false,
    highlights: [
      "Unlimited users",
      "Everything in Growth",
      "Guided onboarding",
      "Priority support",
    ],
    cta: "Talk to sales",
    href: "/enquiry",
  },
};

/** Cheapest first: the order of the plan cards and the comparison columns. */
export const PLAN_ORDER: readonly Plan[] = ["STARTER", "GROWTH", "ENTERPRISE"];

/** Most active members a plan allows, or null for no limit. */
export function seatLimit(plan: Plan): number | null {
  return PLANS[plan].seats;
}

/** Most custom fields a plan allows across leads, accounts, contacts and deals, or null. */
export function customFieldLimit(plan: Plan): number | null {
  return PLANS[plan].customFields;
}

/** Most record types of its own a plan allows, or null for no limit. */
export function recordTypeLimit(plan: Plan): number | null {
  return PLANS[plan].recordTypes;
}

/** Most pipelines a plan allows, the main one included, or null for no limit. */
export function pipelineLimit(plan: Plan): number | null {
  return PLANS[plan].pipelines;
}

export function planAllows(plan: Plan, feature: PlanFeature): boolean {
  return PLANS[plan].features[feature];
}

/**
 * Lead sources (lead engine spec, section 8): "ALL" sources run on every plan, "GROWTH" ones on
 * Growth and Enterprise. A source a plan does not include does not run and shows the plan it needs.
 */
export type LeadSourcePlan = "ALL" | "GROWTH";

const LEAD_SOURCE_PLANS: Record<Plan, readonly LeadSourcePlan[]> = {
  STARTER: ["ALL"],
  GROWTH: ["ALL", "GROWTH"],
  ENTERPRISE: ["ALL", "GROWTH"],
};

export function planIncludesLeadSource(plan: Plan, sourcePlan: LeadSourcePlan): boolean {
  return LEAD_SOURCE_PLANS[plan].includes(sourcePlan);
}

/** The cheapest plan that includes a source of this kind ("Growth" for an upgrade prompt). */
export function leadSourcePlanNeeded(sourcePlan: LeadSourcePlan): Plan {
  return PLAN_ORDER.find((p) => planIncludesLeadSource(p, sourcePlan)) ?? "ENTERPRISE";
}

/** What the lead engine may use per organisation per UTC day (spec section 8). */
export type LeadAllowance = { searches: number; fetches: number; aiCalls: number };

const LEAD_ALLOWANCES: Record<Plan, LeadAllowance> = {
  STARTER: { searches: 0, fetches: 50, aiCalls: 0 },
  GROWTH: { searches: 50, fetches: 500, aiCalls: 500 },
  ENTERPRISE: { searches: 300, fetches: 3_000, aiCalls: 3_000 },
};

export function leadAllowance(plan: Plan): LeadAllowance {
  return LEAD_ALLOWANCES[plan];
}

/** "K450" for a listed price, "Talk to us" when the plan is priced on request. */
export function planPriceLabel(plan: Plan): string {
  const price = PLANS[plan].pricePerSeat;
  return price === null ? "Talk to us" : formatZMW(price);
}

/** The plan named in a signup link (`/signup?plan=growth`). Anything else starts on Starter. */
export function planFromParam(value: string | null | undefined): Plan {
  return value?.toUpperCase() === "GROWTH" ? "GROWTH" : "STARTER";
}

/** One row of the comparison table: a text per plan, or true/false for a tick or a dash. */
export type ComparisonRow = { label: string; values: Record<Plan, string | boolean> };

const all = (value: string | boolean): Record<Plan, string | boolean> => ({
  STARTER: value,
  GROWTH: value,
  ENTERPRISE: value,
});
const fromGrowth: Record<Plan, boolean> = { STARTER: false, GROWTH: true, ENTERPRISE: true };
const enterpriseOnly: Record<Plan, boolean> = { STARTER: false, GROWTH: false, ENTERPRISE: true };

export const PLAN_COMPARISON: { group: string; rows: ComparisonRow[] }[] = [
  {
    group: "Team",
    rows: [
      {
        label: "Users",
        values: { STARTER: "Up to 5", GROWTH: "Up to 25", ENTERPRISE: "Unlimited" },
      },
      { label: "Roles and permissions", values: all(true) },
      { label: "Audit log", values: all(true) },
    ],
  },
  {
    group: "Core CRM",
    rows: [
      { label: "Pipeline board and leads", values: all(true) },
      { label: "Accounts and contacts", values: all(true) },
      { label: "Engagement log", values: all(true) },
      { label: "Dashboards", values: all(true) },
      {
        label: "Custom fields",
        values: { STARTER: "Up to 10", GROWTH: "Up to 50", ENTERPRISE: "Unlimited" },
      },
    ],
  },
  {
    group: "Intelligence",
    rows: [
      { label: "Deal scores and grades", values: all(true) },
      {
        label: "Score explanations",
        values: { STARTER: "Standard wording", GROWTH: "Brutus AI", ENTERPRISE: "Brutus AI" },
      },
      { label: "Cross-sell recommendations", values: all(true) },
      {
        label: "Recommendation wording",
        values: { STARTER: "Standard wording", GROWTH: "Brutus AI", ENTERPRISE: "Brutus AI" },
      },
      { label: "Forecast", values: all(true) },
      { label: "Account-based marketing", values: all(true) },
    ],
  },
  {
    group: "Contracts and integrations",
    rows: [
      { label: "Contracts", values: all(true) },
      { label: "API keys and webhooks", values: fromGrowth },
    ],
  },
  {
    group: "Support",
    rows: [
      { label: "Guided onboarding", values: enterpriseOnly },
      { label: "Priority support", values: enterpriseOnly },
    ],
  },
];
