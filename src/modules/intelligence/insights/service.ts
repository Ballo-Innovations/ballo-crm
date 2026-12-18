// intelligence module, insights - the automated insights feed (E5-06).
// Spec: docs/01-product/04-cross-sell-recommender-spec.md, "Automated insights feed": generated
// by rules (nightly and on seed), each with a type, severity, link target and dismiss.
//
// Pure business logic - no DB access, no I/O. Unit tests: `insights.test.ts`. Every rule is one
// entry in RULES; the thresholds are the constants below.

import type { InsightSeverity } from "@prisma/client";

import { DEFAULT_CURRENCY, formatMoney } from "@/lib/money";
import { word } from "@/modules/industry/service";
import type { NounKey, Vocabulary } from "@/modules/industry/types";
import { DEFAULT_STAGE_CONFIG, isOpenStage, lastOpenStage } from "@/modules/pipeline/service";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import { sectorName, sectorNames, sectorSlug } from "@/modules/sectors/service";
import { DEFAULT_SECTORS, type SectorKey } from "@/modules/sectors/types";

import type { BoardWords } from "./board";
import type { InsightDraft, InsightSnapshot } from "./types";

export const INSIGHT_THRESHOLDS = {
  /** A Gold or Platinum deal is "going quiet" after this many days without activity. */
  quietDays: 10,
  /** A deal is stale, and its grade drops, after more than this many days (scoring spec). */
  staleDays: 30,
  /** "Closing soon" is a close date under this many days away. */
  closingDays: 30,
  maxRenewals: 5,
  maxAtRisk: 3,
} as const;

const DAY_MS = 86_400_000;
const STANDARD_NAMES = sectorNames(DEFAULT_SECTORS);
/** Negotiate: the standard list's last open stage, where no organisation's is given. */
const STANDARD_LAST = lastOpenStage(DEFAULT_STAGE_CONFIG);
const STANDARD_FINAL = { key: STANDARD_LAST.stage, name: STANDARD_LAST.name };
const HIGH = new Set(["GOLD", "PLATINUM"]);

type Deal = InsightSnapshot["deals"][number];
const isOpen = (d: Deal) => isOpenStage(d.stage);
const quietFor = (d: Deal, now: Date) => (now.getTime() - d.lastActivityAt.getTime()) / DAY_MS;
const sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);
const pct = (n: number) => `${Math.round(n * 100)}%`;
/** "1 deal has" / "3 deals have". */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Compact money in the organisation's currency (E12-16): "K1.2M", "$1.2M". */
const compact = (currency: string | undefined, minor: number) =>
  formatMoney(minor, currency ?? DEFAULT_CURRENCY, { compact: true });

type Rule = (s: InsightSnapshot) => InsightDraft[];

const RULES: readonly Rule[] = [
  // "4 Platinum deals have no activity in 10+ days." A Platinum deal cannot be quiet under the
  // scoring spec (it drops below 75 after 7 days), so this watches Gold and Platinum together.
  function quietHighGrade({ deals, now, currency }) {
    const quiet = deals.filter(
      (d) => isOpen(d) && HIGH.has(d.grade) && quietFor(d, now) >= INSIGHT_THRESHOLDS.quietDays,
    );
    if (!quiet.length) return [];
    return [
      {
        type: "QUIET_HIGH_GRADE",
        severity: "WARNING",
        title: `${count(quiet.length, "Gold or Platinum deal has", "Gold or Platinum deals have")} had no activity in ${INSIGHT_THRESHOLDS.quietDays}+ days`,
        body: `${compact(
          currency,
          sum(quiet, (d) => d.weightedValue),
        )} of weighted pipeline is going quiet. Log a call or a meeting to keep the grades.`,
        linkHref: "/pipeline?view=list&grade=GOLD%2CPLATINUM",
        accountId: null,
      },
    ];
  },
  function staleDeals({ deals, now, currency }) {
    const stale = deals.filter((d) => isOpen(d) && quietFor(d, now) > INSIGHT_THRESHOLDS.staleDays);
    if (!stale.length) return [];
    return [
      {
        type: "STALE_DEALS",
        severity: "WARNING",
        title: `${count(stale.length, "open deal has", "open deals have")} had no activity for over ${INSIGHT_THRESHOLDS.staleDays} days`,
        body: `${stale.length === 1 ? "It has" : "Each has"} dropped a grade. ${stale.length === 1 ? "It holds" : "They hold"} ${compact(
          currency,
          sum(stale, (d) => d.amount),
        )} of pipeline.`,
        linkHref: "/pipeline?view=list",
        accountId: null,
      },
    ];
  },
  function closingWithoutBudget({ deals, now, currency }) {
    const due = deals.filter(
      (d) =>
        isOpen(d) &&
        !d.budgetConfirmed &&
        (d.closeDate.getTime() - now.getTime()) / DAY_MS < INSIGHT_THRESHOLDS.closingDays,
    );
    if (!due.length) return [];
    return [
      {
        type: "CLOSING_WITHOUT_BUDGET",
        severity: "WARNING",
        title: `${count(due.length, "deal closes", "deals close")} within ${INSIGHT_THRESHOLDS.closingDays} days without a confirmed budget`,
        body: `${compact(
          currency,
          sum(due, (d) => d.amount),
        )} is due to close. Confirm the budget owner on each.`,
        linkHref: "/pipeline?view=list",
        accountId: null,
      },
    ];
  },
  // The organisation's last open stage (Negotiate on the standard list, E12-17).
  function noEconomicBuyer({ deals, currency, finalStage = STANDARD_FINAL }) {
    const bare = deals.filter((d) => d.stage === finalStage.key && !d.hasEconomicBuyer);
    if (!bare.length) return [];
    return [
      {
        type: "NO_ECONOMIC_BUYER",
        severity: "WARNING",
        title: `${count(bare.length, `deal in ${finalStage.name} has`, `deals in ${finalStage.name} have`)} no economic buyer on ${bare.length === 1 ? "its" : "their"} committee`,
        body: `${compact(
          currency,
          sum(bare, (d) => d.amount),
        )} is being negotiated without the person who signs. Identify the economic buyer.`,
        linkHref: "/pipeline?view=list",
        accountId: null,
      },
    ];
  },
  // "Mining sector pipeline up 32% QoQ - 3 Gold+ deals in Negotiate." Nothing stores last
  // quarter's pipeline yet, so this states the share instead of a change.
  function sectorPipeline({
    deals,
    finalStage = STANDARD_FINAL,
    sectorNames: names = STANDARD_NAMES,
    currency,
  }) {
    const open = deals.filter(isOpen);
    const total = sum(open, (d) => d.weightedValue);
    if (!total) return [];
    const bySector = new Map<SectorKey, Deal[]>();
    for (const d of open) bySector.set(d.sector, [...(bySector.get(d.sector) ?? []), d]);
    const [sector, mine] = [...bySector].sort(
      (a, b) =>
        sum(b[1], (d) => d.weightedValue) - sum(a[1], (d) => d.weightedValue) ||
        a[0].localeCompare(b[0]),
    )[0]!;
    const weighted = sum(mine, (d) => d.weightedValue);
    const strong = mine.filter((d) => d.stage === finalStage.key && HIGH.has(d.grade)).length;
    return [
      {
        type: "SECTOR_PIPELINE",
        severity: "INFO",
        title: `${sectorName(names, sector)} holds ${pct(weighted / total)} of the weighted pipeline`,
        body: `${compact(currency, weighted)} across ${count(mine.length, "open deal", "open deals")}, ${strong} of them Gold or better in ${finalStage.name}.`,
        linkHref: `/pipeline?view=list&sector=${sector}`,
        accountId: null,
      },
    ];
  },
  // "Zanaco contract renews in 42 days; DRAAS recommendation 74%."
  function renewalCrossSell({ accounts }) {
    return accounts
      .filter((a) => a.renewsInDays !== null && a.topRecommendation)
      .sort((a, b) => a.renewsInDays! - b.renewsInDays! || a.name.localeCompare(b.name))
      .slice(0, INSIGHT_THRESHOLDS.maxRenewals)
      .map((a) => ({
        type: "RENEWAL_CROSS_SELL" as const,
        severity: "OPPORTUNITY" as const,
        title: `${a.name}: contract renews in ${count(a.renewsInDays!, "day", "days")}`,
        body: `${a.topRecommendation!.productName} is recommended at ${pct(a.topRecommendation!.probability)}. Bring it to the renewal conversation.`,
        linkHref: `/accounts?open=${a.id}`,
        accountId: a.id,
      }));
  },
  // "DC tour attendees convert 2.1x more often this quarter."
  function tourConversion({ deals, accounts, visitLabel }) {
    const toured = new Set(accounts.filter((a) => a.toured).map((a) => a.id));
    const closed = deals.filter((d) => d.stage === WON_STAGE || d.stage === LOST_STAGE);
    const rate = (xs: Deal[]) =>
      xs.length ? xs.filter((d) => d.stage === WON_STAGE).length / xs.length : null;
    const withTour = rate(closed.filter((d) => toured.has(d.accountId)));
    const without = rate(closed.filter((d) => !toured.has(d.accountId)));
    if (withTour === null || without === null || withTour <= without) return [];
    const times = without > 0 ? `${Math.round((withTour / without) * 10) / 10}x ` : "";
    return [
      {
        type: "TOUR_CONVERSION",
        severity: "INFO",
        title: `${visitLabel ?? "Data-centre tour"} attendees convert ${times}more often`,
        body: `${pct(withTour)} of closed deals on accounts that toured were won, against ${pct(without)} on those that did not.`,
        linkHref: "/engagement",
        accountId: null,
      },
    ];
  },
  function atRiskAccounts({ accounts, currency }) {
    return accounts
      .filter((a) => a.lifecycle === "AT_RISK" && a.arr > 0)
      .sort((a, b) => b.arr - a.arr || a.name.localeCompare(b.name))
      .slice(0, INSIGHT_THRESHOLDS.maxAtRisk)
      .map((a) => ({
        type: "AT_RISK_ACCOUNT" as const,
        severity: "WARNING" as const,
        title: `${a.name} is at risk`,
        body: `${compact(currency, a.arr)} of annual recurring revenue depends on it. Check its health and open issues.`,
        linkHref: `/accounts?open=${a.id}`,
        accountId: a.id,
      }));
  },
  // E7-06: one insight per contract at its 90, 60 and 30 day marks. The mark is in the link, so
  // reaching the next mark replaces the insight with a new one, and a re-run changes nothing.
  // E19-04: a handover running late tells the account owner, once per account.
  function overdueHandovers({ overdueHandovers = [] }) {
    const byAccount = new Map<string, typeof overdueHandovers>();
    for (const h of overdueHandovers) {
      byAccount.set(h.accountId, [...(byAccount.get(h.accountId) ?? []), h]);
    }
    return [...byAccount.values()].map((hs) => {
      const steps = hs.flatMap((h) => h.steps);
      const first = hs[0]!;
      return {
        type: "HANDOVER_OVERDUE" as const,
        severity: "WARNING" as const,
        title: `${first.accountName}: ${count(steps.length, "handover step is", "handover steps are")} overdue`,
        body: `"${steps[0]}" on ${first.dealName} is past its date. Chase it so the customer goes live on time.`,
        linkHref: `/accounts?open=${first.accountId}`,
        accountId: first.accountId,
      };
    });
  },
  // E19-05: an open High or Critical case tells the account owner, and holds upsell there.
  function openCases({ openCases = [] }) {
    const byAccount = new Map<string, typeof openCases>();
    for (const c of openCases)
      byAccount.set(c.accountId, [...(byAccount.get(c.accountId) ?? []), c]);
    return [...byAccount.values()].map((cases) => {
      const first = cases.find((c) => c.severity === "CRITICAL") ?? cases[0]!;
      const more = cases.length - 1;
      return {
        type: "OPEN_CASE" as const,
        severity: "WARNING" as const,
        title: `${first.accountName}: ${first.severity === "CRITICAL" ? "critical" : "high"} support case open`,
        body: `"${first.subject}"${more ? ` and ${count(more, "other case", "other cases")}` : ""} need${more ? "" : "s"} resolving. Hold upsell until then.`,
        linkHref: `/accounts?open=${first.accountId}&section=cases`,
        accountId: first.accountId,
      };
    });
  },
  function contractRenewals({ renewals = [], now }) {
    return renewals.flatMap((c) => {
      const days = Math.ceil((c.endDate.getTime() - now.getTime()) / DAY_MS);
      if (days < 0 || days > 90) return [];
      const mark = days <= 30 ? 30 : days <= 60 ? 60 : 90;
      return [
        {
          type: "CONTRACT_RENEWAL" as const,
          severity: mark === 30 ? ("WARNING" as const) : ("INFO" as const),
          title: `${c.accountName}: contract ends in ${count(days, "day", "days")}`,
          body: `"${c.title}" has reached its ${mark}-day renewal mark. Start the renewal conversation.`,
          linkHref: `/contracts/renewals?open=${c.contractId}&mark=${mark}`,
          accountId: c.accountId,
        },
      ];
    });
  },
  function sectorWhitespace({ accounts, sectorNames: names = STANDARD_NAMES, currency }) {
    const bySector = new Map<SectorKey, typeof accounts>();
    for (const a of accounts) {
      if (a.whitespaceValue > 0) bySector.set(a.sector, [...(bySector.get(a.sector) ?? []), a]);
    }
    const top = [...bySector].sort(
      (a, b) =>
        sum(b[1], (x) => x.whitespaceValue) - sum(a[1], (x) => x.whitespaceValue) ||
        a[0].localeCompare(b[0]),
    )[0];
    if (!top) return [];
    const [sector, mine] = top;
    return [
      {
        type: "SECTOR_WHITESPACE",
        severity: "OPPORTUNITY",
        title: `${sectorName(names, sector)} has ${compact(
          currency,
          sum(mine, (a) => a.whitespaceValue),
        )} of whitespace`,
        body: `${count(mine.length, "account has", "accounts have")} recommended products they do not have yet, at list price.`,
        linkHref: `/forecast/vsi/${sectorSlug(sector)}`,
        accountId: null,
      },
    ];
  },
];

const SEVERITY_ORDER: Record<InsightSeverity, number> = { WARNING: 0, OPPORTUNITY: 1, INFO: 2 };

/** Every insight the rules find in the snapshot: warnings first, then opportunities, then info. */
export function generateInsights(snapshot: InsightSnapshot): InsightDraft[] {
  return RULES.flatMap((rule) => rule(snapshot))
    .map((insight, i) => ({ insight, i }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.insight.severity] - SEVERITY_ORDER[b.insight.severity] || a.i - b.i,
    )
    .map(({ insight }) => insight);
}

type Keyed = { type: string; accountId: string | null; linkHref: string | null };

/** What makes two runs' insights "the same one": its type, its account and where it links. */
export function insightKey(i: Keyed): string {
  return `${i.type}|${i.accountId ?? ""}|${i.linkHref ?? ""}`;
}

type Stored = Keyed & { id: string; title: string; body: string; severity: InsightSeverity };

/**
 * How to bring the stored feed in line with a new run without losing a dismissal: an insight
 * that is still true keeps its row (and so its dismissed flag) and gets the new wording, a new
 * one is created, and one that is no longer true is removed.
 */
export function planInsightSync(
  drafts: readonly InsightDraft[],
  stored: readonly Stored[],
): {
  create: InsightDraft[];
  update: { id: string; data: Pick<InsightDraft, "title" | "body" | "severity"> }[];
  remove: string[];
} {
  const existing = new Map(stored.map((s) => [insightKey(s), s]));
  const wanted = new Set(drafts.map(insightKey));
  const create: InsightDraft[] = [];
  const update: { id: string; data: Pick<InsightDraft, "title" | "body" | "severity"> }[] = [];
  for (const d of drafts) {
    const row = existing.get(insightKey(d));
    if (!row) create.push(d);
    else if (row.title !== d.title || row.body !== d.body || row.severity !== d.severity) {
      update.push({ id: row.id, data: { title: d.title, body: d.body, severity: d.severity } });
    }
  }
  return {
    create,
    update,
    remove: stored.filter((s) => !wanted.has(insightKey(s))).map((s) => s.id),
  };
}

/**
 * The Insights page's words for an organisation, in lower case (page review): its own words for
 * an account and a deal, and what the rules look at ("admissions, families, activities and
 * enrolment agreements" for a school). Contracts are left out while they are switched off.
 */
export function insightWords(v: Vocabulary, contractsOn: boolean): BoardWords {
  const many = (noun: NounKey) => word(v, noun, { plural: true, lower: true });
  const looked: NounKey[] = ["deal", "account", "engagement"];
  if (contractsOn) looked.push("contract");
  const scope = looked.map(many);
  return {
    account: { one: word(v, "account", { lower: true }), many: many("account") },
    deals: many("deal"),
    scope: `${scope.slice(0, -1).join(", ")} and ${scope[scope.length - 1]}`,
  };
}
