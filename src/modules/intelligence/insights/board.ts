// intelligence module, insights - the Insights tab (design E): insights grouped under the
// account they concern, this week against last week, and the Brutus briefing sentence. Every
// name and number comes from the data given.
//
// Pure business logic with no imports beyond types, so the client board can group too.
// Unit tests: `board.test.ts`.

import type { InsightSeverity } from "@prisma/client";

const DAY_MS = 86_400_000;

/** An account an insight concerns, with the open pipeline (minor units) the user can see. */
export type BoardAccount = { id: string; name: string; sector: string; atStake: number };

export type AccountGroup<T> = { account: BoardAccount; items: T[]; warnings: number };

type Groupable = { accountId: string | null; severity: InsightSeverity };

/**
 * Each insight under its account; accounts ranked by money at stake, then warnings, then number
 * of insights, then name. Insights with no account, or one not given, are "across the business".
 */
export function groupInsightsByAccount<T extends Groupable>(
  items: readonly T[],
  accounts: ReadonlyMap<string, BoardAccount>,
): { groups: AccountGroup<T>[]; across: T[] } {
  const byId = new Map<string, AccountGroup<T>>();
  const across: T[] = [];
  for (const item of items) {
    const account = item.accountId ? accounts.get(item.accountId) : undefined;
    if (!account) {
      across.push(item);
      continue;
    }
    const group = byId.get(account.id) ?? { account, items: [], warnings: 0 };
    group.items.push(item);
    if (item.severity === "WARNING") group.warnings += 1;
    byId.set(account.id, group);
  }
  const groups = [...byId.values()].sort(
    (a, b) =>
      b.account.atStake - a.account.atStake ||
      b.warnings - a.warnings ||
      b.items.length - a.items.length ||
      a.account.name.localeCompare(b.account.name),
  );
  return { groups, across };
}

export type WeekSummary = {
  open: Record<InsightSeverity, number>;
  total: number;
  /** Raised in the last seven days and still open. */
  newThisWeek: number;
  /** Raised before this week and still open. */
  carriedOver: number;
  dismissedThisWeek: number;
  since: Date;
};

/** Open insights now, by severity, split into raised this week and still open from before. */
export function weekSummary(
  items: readonly { severity: InsightSeverity; createdAt: Date }[],
  dismissedThisWeek: number,
  now: Date,
): WeekSummary {
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const open: Record<InsightSeverity, number> = { WARNING: 0, OPPORTUNITY: 0, INFO: 0 };
  let newThisWeek = 0;
  for (const i of items) {
    open[i.severity] += 1;
    if (i.createdAt >= since) newThisWeek += 1;
  }
  return {
    open,
    total: items.length,
    newThisWeek,
    carriedOver: items.length - newThisWeek,
    dismissedThisWeek,
    since,
  };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The organisation's words the Insights tab speaks in, in lower case (page review): the page
 * builds them from its vocabulary (`insightWords`). Without them, the B2B words below.
 */
export type BoardWords = {
  /** "account" and "accounts", or the organisation's ("family" and "families"). */
  account: { one: string; many: string };
  /** "deals", or the organisation's ("admissions"). */
  deals: string;
  /** What the rules look at: "deals, accounts, engagements and contracts". */
  scope: string;
};

export const BOARD_WORDS: BoardWords = {
  account: { one: "account", many: "accounts" },
  deals: "deals",
  scope: "deals, accounts, engagements and contracts",
};

/** The template sentence on the Brutus card: the account with most at stake, then the totals. */
export function insightsBriefing<T>(
  groups: readonly AccountGroup<T>[],
  across: readonly T[],
  week: WeekSummary,
  money: (minor: number) => string,
  words: BoardWords = BOARD_WORDS,
): { headline: string; detail: string } {
  const tail = `${week.newThisWeek} new this week, ${week.dismissedThisWeek} dismissed.`;
  if (week.total === 0) {
    return { headline: "Nothing is flagged right now.", detail: `No open insights. ${tail}` };
  }
  const top = groups[0];
  const headline = !top
    ? `${count(across.length, "insight", "insights")} across the business, none on a single ${words.account.one}.`
    : top.account.atStake > 0
      ? `${top.account.name} has the most at stake: ${money(top.account.atStake)} in open ${words.deals}, with ${count(top.items.length, "insight", "insights")}.`
      : `${top.account.name} has the most flags: ${count(top.items.length, "insight", "insights")}.`;
  const where = [
    groups.length ? `on ${count(groups.length, words.account.one, words.account.many)}` : "",
    across.length ? "across the business" : "",
  ]
    .filter(Boolean)
    .join(" and ");
  const detail =
    `${count(week.total, "open insight", "open insights")} ${where}: ` +
    `${count(week.open.WARNING, "warning", "warnings")}, ` +
    `${count(week.open.OPPORTUNITY, "opportunity", "opportunities")}, ` +
    `${week.open.INFO} for information. ${tail}`;
  return { headline, detail };
}
