// intelligence module, recommender - types for the cross-sell rule engine (E5-01).
// Spec: docs/01-product/04-cross-sell-recommender-spec.md.

import type { Lifecycle } from "@prisma/client";

import type { SectorKey } from "@/modules/sectors/types";

export type CatalogueProduct = {
  code: string;
  name: string;
  category: string;
  /** Annual list price in ngwee. */
  listPrice: number;
};

/** One row of the spec's rule table. Every rule also requires the account to lack the product. */
export type Rule = {
  id: number;
  /** Product codes the account must already have (all of them). */
  has?: readonly string[];
  /** The account must have at least one product in this category. */
  hasCategory?: string;
  /** The account's sector must be one of these. */
  sectors?: readonly SectorKey[];
  /** The account must have at least this many sites. */
  minSites?: number;
  /** Share of sector peers that must have the product (rule 6); recommends any such product. */
  peerAdoptionAbove?: number;
  /** The product to recommend, or "*" for "that product" (rule 6). */
  recommend: string;
  /** Base probability. */
  p: number;
  reason: string;
};

export type ModifierKey =
  | "dcTour180d"
  | "demoOfProduct"
  | "championExists"
  | "atRisk"
  | "openEscalation"
  | "renewalWithin90d";

/** Everything the rules and modifiers read about one account. Plain values: the engine is pure. */
export type AccountFacts = {
  sector: SectorKey;
  sites: number;
  lifecycle: Lifecycle;
  /** Product codes the account has an active subscription for. */
  owned: readonly string[];
  /** Attended a data-centre tour in the last 180 days. */
  dcTourWithin180d: boolean;
  /** Product codes the account has had a demo of. */
  demoedProducts: readonly string[];
  /** Someone holds the Champion role on one of the account's open deals. */
  championExists: boolean;
  openEscalations: number;
  /** A contract of the account ends within 90 days. */
  renewalWithin90d: boolean;
};

/** Share of the account's sector peers (0 to 1) that have each product. */
export type PeerAdoption = Readonly<Record<string, number>>;

export type RecommendationResult = {
  productCode: string;
  productName: string;
  /** 0.05 to 0.95, two decimals. */
  probability: number;
  /** The product's annual list price, in ngwee. */
  estimatedValue: number;
  /** The rule that fired first, then every modifier that moved the probability. */
  reasons: string[];
  /** The ids of the rules that recommended this product. */
  ruleIds: number[];
  /** Base probability before modifiers (the highest among the rules that fired). */
  baseProbability: number;
  modifiers: { key: ModifierKey; delta: number }[];
};

// ---------- Whitespace matrix (E5-05) ----------

export type WhitespaceCell =
  | { code: string; state: "owned" }
  | { code: string; state: "recommended"; probability: number }
  | { code: string; state: "none" };

export type WhitespaceMatrix = {
  /** One column per catalogue product, with how many of the accounts own or are recommended it. */
  products: { code: string; name: string; listPrice: number; owned: number; recommended: number }[];
  /** One row per account, by name; `cells` are in the same order as `products`. */
  rows: { id: string; name: string; cells: WhitespaceCell[]; whitespaceValue: number }[];
  /** Sum of the list price of every recommended product (VSI spec, "Whitespace value"). */
  whitespaceValue: number;
};
