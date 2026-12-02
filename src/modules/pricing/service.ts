// pricing module - how a quote line is priced (E15-03). Pure functions; the spec and its
// worked examples are docs/01-product/06-pricing-spec.md, each a test in service.test.ts.

export type Tier = { minQty: number; unitPrice: number };
export type TermStep = { minMonths: number; bps: number };

export type RuleConfig =
  | { kind: "TIER"; tiers: Tier[] }
  | { kind: "TERM"; steps: TermStep[] }
  | { kind: "VOLUME"; minTotal: number; bps: number }
  | { kind: "BUNDLE"; withCodes: string[]; bps: number };

export type RuleKind = RuleConfig["kind"];

/** The rule kinds, in the order they apply. */
export const RULE_KINDS = [
  { kind: "TIER", label: "Quantity tiers", help: "A lower unit price from a quantity up." },
  { kind: "TERM", label: "Term discount", help: "A percentage off for a long enough contract." },
  {
    kind: "VOLUME",
    label: "Volume discount",
    help: "A percentage off once the line is large enough.",
  },
  {
    kind: "BUNDLE",
    label: "Bundle price",
    help: "A percentage off when named products are bought together.",
  },
] as const satisfies readonly { kind: RuleKind; label: string; help: string }[];

export const RULE_ORDER: readonly RuleKind[] = RULE_KINDS.map((k) => k.kind);

export type PricedProduct = {
  code: string;
  name: string;
  /** Ngwee per unit per year. */
  listPrice: number;
  /** One-off ngwee per line. */
  setupFee: number;
  rules: RuleConfig[];
};

export type LineInput = {
  productCode: string;
  quantity: number;
  termMonths: number;
  /** Ngwee the rep takes off by hand. */
  manualDiscount?: number;
};

export type AppliedRule = { kind: RuleKind; label: string; amount: number };

export type PricedLine = {
  productCode: string;
  description: string;
  quantity: number;
  termMonths: number;
  unitPrice: number;
  listTotal: number;
  applied: AppliedRule[];
  ruleDiscount: number;
  manualDiscount: number;
  setupFee: number;
  total: number;
};

/** Nearest ngwee, halves up (amounts here are never negative). */
export function roundNgwee(value: number): number {
  return Math.floor(value + 0.5);
}

const pct = (bps: number) =>
  `${(bps / 100).toLocaleString("en-ZM", { maximumFractionDigits: 2 })}%`;

function ruleOf<K extends RuleKind>(rules: RuleConfig[], kind: K) {
  return rules.find((r) => r.kind === kind) as Extract<RuleConfig, { kind: K }> | undefined;
}

/** The tier for a quantity: the highest minQty reached, or none. */
export function tierFor(tiers: readonly Tier[], quantity: number): Tier | null {
  let found: Tier | null = null;
  for (const t of [...tiers].sort((a, b) => a.minQty - b.minQty)) {
    if (quantity >= t.minQty) found = t;
  }
  return found;
}

export function termStepFor(steps: readonly TermStep[], months: number): TermStep | null {
  let found: TermStep | null = null;
  for (const s of [...steps].sort((a, b) => a.minMonths - b.minMonths)) {
    if (months >= s.minMonths) found = s;
  }
  return found;
}

/**
 * Prices one line (spec "Order and rounding"). `onQuote` is every product code on the quote,
 * for bundles.
 */
export function priceQuoteLine(
  product: PricedProduct,
  line: LineInput,
  onQuote: readonly string[] = [product.code],
): PricedLine {
  // Multiply before dividing, so whole-year terms stay exact.
  const forTerm = (unit: number) => roundNgwee((unit * line.quantity * line.termMonths) / 12);
  const listTotal = forTerm(product.listPrice);
  const applied: AppliedRule[] = [];
  let unitPrice = product.listPrice;
  let amount = listTotal;

  const tier = ruleOf(product.rules, "TIER");
  const reached = tier ? tierFor(tier.tiers, line.quantity) : null;
  if (reached && reached.unitPrice < product.listPrice) {
    unitPrice = reached.unitPrice;
    const tiered = forTerm(unitPrice);
    applied.push({
      kind: "TIER",
      label: `${reached.minQty}+ units at the tier price`,
      amount: amount - tiered,
    });
    amount = tiered;
  }

  const takeOff = (kind: RuleKind, label: string, bps: number) => {
    const off = roundNgwee((amount * bps) / 10_000);
    if (off <= 0) return;
    applied.push({ kind, label, amount: off });
    amount -= off;
  };

  const term = ruleOf(product.rules, "TERM");
  const step = term ? termStepFor(term.steps, line.termMonths) : null;
  if (step) takeOff("TERM", `${pct(step.bps)} off for ${step.minMonths}+ months`, step.bps);

  const volume = ruleOf(product.rules, "VOLUME");
  if (volume && amount >= volume.minTotal) {
    takeOff("VOLUME", `${pct(volume.bps)} volume discount`, volume.bps);
  }

  const bundle = ruleOf(product.rules, "BUNDLE");
  if (bundle && bundle.withCodes.length && bundle.withCodes.every((c) => onQuote.includes(c))) {
    takeOff("BUNDLE", `${pct(bundle.bps)} bundle discount`, bundle.bps);
  }

  const manualDiscount = Math.min(Math.max(0, roundNgwee(line.manualDiscount ?? 0)), amount);
  amount -= manualDiscount;
  const ruleDiscount = applied.reduce((sum, r) => sum + r.amount, 0);
  return {
    productCode: product.code,
    description: product.name,
    quantity: line.quantity,
    termMonths: line.termMonths,
    unitPrice,
    listTotal,
    applied,
    ruleDiscount,
    manualDiscount,
    setupFee: product.setupFee,
    total: amount + product.setupFee,
  };
}

export type PricedQuote = {
  lines: PricedLine[];
  listTotal: number;
  discountTotal: number;
  setupTotal: number;
  total: number;
};

/** Prices every line; totals are the sums of the lines. Unknown products are an error. */
export function priceQuote(
  products: readonly PricedProduct[],
  lines: readonly LineInput[],
): PricedQuote {
  const codes = lines.map((l) => l.productCode);
  const priced = lines.map((line) => {
    const product = products.find((p) => p.code === line.productCode);
    if (!product) throw new Error(`Unknown product ${line.productCode}`);
    return priceQuoteLine(product, line, codes);
  });
  const sum = (f: (l: PricedLine) => number) => priced.reduce((s, l) => s + f(l), 0);
  return {
    lines: priced,
    listTotal: sum((l) => l.listTotal),
    discountTotal: sum((l) => l.ruleDiscount + l.manualDiscount),
    setupTotal: sum((l) => l.setupFee),
    total: sum((l) => l.total),
  };
}
