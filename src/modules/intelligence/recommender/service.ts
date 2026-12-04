// intelligence module, recommender - the cross-sell rule engine (E5-01).
// Spec: docs/01-product/04-cross-sell-recommender-spec.md. Deterministic and explainable: the
// rules and the modifiers are the only things that decide a recommendation. Each organisation
// keeps its own rules (E12-20, `RecommendationRule`); `RULES` below is the spec's table, the
// default set the demo organisation and the tests use.
//
// Pure business logic - no DB access, no I/O. Unit tests: `recommender.test.ts`.

import type {
  AccountFacts,
  CatalogueProduct,
  ModifierKey,
  PeerAdoption,
  RecommendationResult,
  Rule,
  WhitespaceCell,
  WhitespaceMatrix,
} from "./types";

/**
 * `IF conditions THEN recommend product WITH base probability AND reason` (the spec's table).
 * The default set: the migration `20261203190000_recommendation_rules` copied it to every
 * organisation that has the products it names, and the seed writes it for the demo.
 */
export const RULES: readonly Rule[] = [
  {
    id: 1,
    has: ["COLO"],
    recommend: "DRAAS",
    p: 0.55,
    reason: "Colocation customers without disaster recovery",
  },
  { id: 2, has: ["CLOUD"], recommend: "BACKUP", p: 0.6, reason: "Cloud compute without backup" },
  {
    id: 3,
    has: ["FIB"],
    sectors: ["BANKING", "GOVERNMENT"],
    recommend: "MSEC",
    p: 0.5,
    reason: "Regulated sector on fibre without managed security",
  },
  {
    id: 4,
    has: ["FIB"],
    minSites: 3,
    recommend: "MPLS",
    p: 0.45,
    reason: "Multi-site customer without private WAN",
  },
  {
    id: 5,
    hasCategory: "Connectivity",
    recommend: "VOICE",
    p: 0.35,
    reason: "Connectivity customer without voice",
  },
  {
    id: 6,
    peerAdoptionAbove: 0.6,
    recommend: "*",
    p: 0.4,
    reason: "Sector peers have adopted this product",
  },
];

type Modifier = {
  key: ModifierKey;
  /** Added to the base probability when it applies. */
  delta: number;
  applies: (facts: AccountFacts, productCode: string) => boolean;
  reason: string;
};

/** The spec's additive modifiers. */
export const MODIFIERS: readonly Modifier[] = [
  {
    key: "dcTour180d",
    delta: 0.15,
    applies: (f) => f.dcTourWithin180d,
    reason: "Attended a data-centre tour in the last 180 days",
  },
  {
    key: "demoOfProduct",
    delta: 0.2,
    applies: (f, code) => f.demoedProducts.includes(code),
    reason: "Has seen a demo of this product",
  },
  {
    key: "championExists",
    delta: 0.05,
    applies: (f) => f.championExists,
    reason: "Has a champion on an open deal",
  },
  {
    key: "atRisk",
    delta: -0.2,
    applies: (f) => f.lifecycle === "AT_RISK",
    reason: "Account is at risk",
  },
  {
    key: "openEscalation",
    delta: -0.1,
    applies: (f) => f.openEscalations > 0,
    reason: "Has an open escalation",
  },
  {
    key: "renewalWithin90d",
    delta: 0.1,
    applies: (f) => f.renewalWithin90d,
    reason: "Contract renews within 90 days",
  },
];

/** Probabilities never leave this range. */
export const PROBABILITY_CLAMP = { min: 0.05, max: 0.95 } as const;

/** How many recommendations an account is shown. */
export const TOP_RECOMMENDATIONS = 3;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function clampProbability(p: number): number {
  return round2(Math.min(PROBABILITY_CLAMP.max, Math.max(PROBABILITY_CLAMP.min, p)));
}

/** "+15%" or "-20%" for a modifier's delta. */
export function formatDelta(delta: number): string {
  const pct = Math.round(Math.abs(delta) * 100);
  return `${delta < 0 ? "-" : "+"}${pct}%`;
}

/** The products a rule recommends for this account (rule 6 can recommend several). */
function fires(
  rule: Rule,
  facts: AccountFacts,
  catalogue: readonly CatalogueProduct[],
  peers: PeerAdoption,
): string[] {
  const owned = new Set(facts.owned);
  if (rule.has && !rule.has.every((code) => owned.has(code))) return [];
  if (
    rule.hasCategory &&
    !catalogue.some((p) => p.category === rule.hasCategory && owned.has(p.code))
  ) {
    return [];
  }
  // No sectors means any sector (a stored rule keeps an empty list).
  if (rule.sectors?.length && !rule.sectors.includes(facts.sector)) return [];
  if (rule.minSites !== undefined && facts.sites < rule.minSites) return [];
  const candidates =
    rule.recommend === "*"
      ? catalogue
          .filter((p) => (peers[p.code] ?? 0) > (rule.peerAdoptionAbove ?? 1))
          .map((p) => p.code)
      : [rule.recommend];
  // Every rule ends with "and the account lacks it".
  return candidates.filter((code) => !owned.has(code));
}

/**
 * Every recommendation the rules give this account, most likely first. A product recommended
 * by more than one rule keeps the highest base probability and lists that rule's reason first.
 * Modifiers are added to the base and the result is clamped to 0.05 to 0.95.
 */
export function recommend(
  facts: AccountFacts,
  catalogue: readonly CatalogueProduct[],
  peers: PeerAdoption = {},
  rules: readonly Rule[] = RULES,
): RecommendationResult[] {
  const byProduct = new Map<string, Rule[]>();
  for (const rule of rules) {
    for (const code of fires(rule, facts, catalogue, peers)) {
      byProduct.set(code, [...(byProduct.get(code) ?? []), rule]);
    }
  }
  const out: RecommendationResult[] = [];
  for (const [code, fired] of byProduct) {
    const product = catalogue.find((p) => p.code === code);
    if (!product) continue; // a rule naming a product that is not in the catalogue
    const ranked = [...fired].sort((a, b) => b.p - a.p || a.id - b.id);
    const base = ranked[0]!.p;
    const applied = MODIFIERS.filter((m) => m.applies(facts, code));
    out.push({
      productCode: code,
      productName: product.name,
      probability: clampProbability(base + applied.reduce((sum, m) => sum + m.delta, 0)),
      estimatedValue: product.listPrice,
      reasons: [
        ...ranked.map((r) => r.reason),
        ...applied.map((m) => `${m.reason} (${formatDelta(m.delta)})`),
      ],
      ruleIds: ranked.map((r) => r.id),
      baseProbability: base,
      modifiers: applied.map((m) => ({ key: m.key, delta: m.delta })),
    });
  }
  return out.sort(
    (a, b) =>
      b.probability - a.probability ||
      b.estimatedValue - a.estimatedValue ||
      a.productCode.localeCompare(b.productCode),
  );
}

/** The account's top three recommendations (the spec's output per account). */
export function topRecommendations(
  facts: AccountFacts,
  catalogue: readonly CatalogueProduct[],
  peers: PeerAdoption = {},
  rules: readonly Rule[] = RULES,
): RecommendationResult[] {
  return recommend(facts, catalogue, peers, rules).slice(0, TOP_RECOMMENDATIONS);
}

/**
 * Share of an account's sector peers that have each product: the other accounts in the sector
 * that own it, over the number of other accounts. Empty when the account has no peers.
 */
export function peerAdoption(peersOwned: readonly (readonly string[])[]): PeerAdoption {
  if (!peersOwned.length) return {};
  const counts = new Map<string, number>();
  for (const owned of peersOwned) {
    for (const code of new Set(owned)) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].map(([code, n]) => [code, n / peersOwned.length]));
}

/** "Recommend {product} ({p}%): {reasons joined}." - the spec's fallback narrative. */
export function recommendationTemplate(
  r: Pick<RecommendationResult, "productName" | "probability"> & { reasons: readonly string[] },
): string {
  return `Recommend ${r.productName} (${Math.round(r.probability * 100)}%): ${r.reasons.join("; ")}.`;
}

// ---------- Whitespace matrix (E5-05) ----------

/**
 * Accounts x products for one group of accounts (a sector): each cell is owned, recommended
 * (with the rule engine's probability) or neither. The other accounts in the group are each
 * account's peers for rule 6. Whitespace value is the list price of every recommended product.
 */
export function buildWhitespaceMatrix(
  accounts: readonly { id: string; name: string; facts: AccountFacts }[],
  catalogue: readonly CatalogueProduct[],
  rules: readonly Rule[] = RULES,
): WhitespaceMatrix {
  const rows = accounts
    .map((account) => {
      const peers = peerAdoption(
        accounts.filter((a) => a.id !== account.id).map((a) => a.facts.owned),
      );
      const recommended = new Map(
        recommend(account.facts, catalogue, peers, rules).map((r) => [
          r.productCode,
          r.probability,
        ]),
      );
      const owned = new Set(account.facts.owned);
      const cells: WhitespaceCell[] = catalogue.map((p) =>
        owned.has(p.code)
          ? { code: p.code, state: "owned" }
          : recommended.has(p.code)
            ? { code: p.code, state: "recommended", probability: recommended.get(p.code)! }
            : { code: p.code, state: "none" },
      );
      return {
        id: account.id,
        name: account.name,
        cells,
        whitespaceValue: catalogue.reduce(
          (sum, p, i) => sum + (cells[i]!.state === "recommended" ? p.listPrice : 0),
          0,
        ),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    products: catalogue.map((p, i) => ({
      code: p.code,
      name: p.name,
      listPrice: p.listPrice,
      owned: rows.filter((r) => r.cells[i]!.state === "owned").length,
      recommended: rows.filter((r) => r.cells[i]!.state === "recommended").length,
    })),
    rows,
    whitespaceValue: rows.reduce((sum, r) => sum + r.whitespaceValue, 0),
  };
}
