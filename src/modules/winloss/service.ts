// winloss module - the rules (E21-10). Why the organisation wins and loses deals, worked out
// from its own closed deals: by group, by source, by engagement, by time, by stage and by loss
// reason. Pure: the deals come in, the findings come out. Brutus only words them.

import { checkFacts, type Accepted } from "@/modules/intelligence/narrative/service";

/** At least this many closed deals before anything is said. */
export const MIN_CLOSED = 10;
/** A group needs this many closed deals to be compared. */
export const MIN_GROUP = 3;
/** "Engaged" means at least this many logged calls, visits or messages. */
export const ENGAGED = 2;

export type ClosedDeal = {
  won: boolean;
  /** The group's name in the organisation's words (its sector list). */
  group: string;
  /** Where it came from: the lead's channel or source, or "Added by hand". */
  source: string;
  /** Days from created to closed. */
  days: number;
  engagements: number;
  lostReason: string | null;
  /** Days spent in each stage (by its name) before closing. */
  stageDays: Record<string, number>;
};

export type Rate = { name: string; won: number; closed: number; rate: number };

export type WinLoss =
  | { enough: false; closed: number; needed: number }
  | {
      enough: true;
      overall: Rate;
      groups: Rate[];
      sources: Rate[];
      engagement: { engaged: Rate; quiet: Rate } | null;
      days: { won: number | null; lost: number | null };
      stall: { stage: string; lostDays: number; wonDays: number | null } | null;
      lossReasons: { reason: string; count: number }[];
      findings: string[];
    };

const pct = (r: number) => `${Math.round(r * 100)}%`;
const avg = (xs: number[]) =>
  xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
const rateOf = (name: string, ds: readonly ClosedDeal[]): Rate => {
  const won = ds.filter((d) => d.won).length;
  return { name, won, closed: ds.length, rate: ds.length ? won / ds.length : 0 };
};

function byKey(deals: readonly ClosedDeal[], key: (d: ClosedDeal) => string): Rate[] {
  const groups = new Map<string, ClosedDeal[]>();
  for (const d of deals) groups.set(key(d), [...(groups.get(key(d)) ?? []), d]);
  return [...groups]
    .map(([name, ds]) => rateOf(name, ds))
    .filter((r) => r.closed >= MIN_GROUP)
    .sort((a, b) => b.rate - a.rate || b.closed - a.closed || a.name.localeCompare(b.name));
}

/** Everything the Insights tab says about winning and losing, from the closed deals. */
export function winLoss(
  deals: readonly ClosedDeal[],
  words: { deals: string; group: string },
): WinLoss {
  if (deals.length < MIN_CLOSED) {
    return { enough: false, closed: deals.length, needed: MIN_CLOSED - deals.length };
  }
  const overall = rateOf("All", deals);
  const groups = byKey(deals, (d) => d.group);
  const sources = byKey(deals, (d) => d.source);
  const engagedDeals = deals.filter((d) => d.engagements >= ENGAGED);
  const quietDeals = deals.filter((d) => d.engagements < ENGAGED);
  const engagement =
    engagedDeals.length >= MIN_GROUP && quietDeals.length >= MIN_GROUP
      ? { engaged: rateOf("Engaged", engagedDeals), quiet: rateOf("Quiet", quietDeals) }
      : null;
  const won = deals.filter((d) => d.won);
  const lost = deals.filter((d) => !d.won);
  const days = { won: avg(won.map((d) => d.days)), lost: avg(lost.map((d) => d.days)) };

  // Where lost deals sat longest, against how long won deals sat in the same stage.
  const stageNames = [...new Set(lost.flatMap((d) => Object.keys(d.stageDays)))];
  const stall =
    lost.length >= MIN_GROUP
      ? (stageNames
          .map((stage) => ({
            stage,
            lostDays: avg(lost.map((d) => d.stageDays[stage] ?? 0)) ?? 0,
            wonDays: avg(won.filter((d) => stage in d.stageDays).map((d) => d.stageDays[stage]!)),
          }))
          .filter((s) => s.lostDays > 0)
          .sort((a, b) => b.lostDays - a.lostDays || a.stage.localeCompare(b.stage))[0] ?? null)
      : null;

  const reasons = new Map<string, number>();
  for (const d of lost)
    if (d.lostReason) reasons.set(d.lostReason, (reasons.get(d.lostReason) ?? 0) + 1);
  const lossReasons = [...reasons]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  const findings = [
    `You won ${overall.won} of ${overall.closed} closed ${words.deals} (${pct(overall.rate)}).`,
  ];
  if (groups.length >= 2) {
    const best = groups[0]!;
    const worst = groups[groups.length - 1]!;
    if (best.rate > worst.rate) {
      findings.push(
        `${best.name} wins most often, ${pct(best.rate)} (${best.won} of ${best.closed}); ${worst.name} least, ${pct(worst.rate)} (${worst.won} of ${worst.closed}).`,
      );
    }
  }
  if (sources.length >= 2 && sources[0]!.rate > sources[sources.length - 1]!.rate) {
    const s = sources[0]!;
    findings.push(
      `${words.deals[0]!.toUpperCase()}${words.deals.slice(1)} from ${s.name} win ${pct(s.rate)} (${s.won} of ${s.closed}).`,
    );
  }
  if (engagement && engagement.engaged.rate !== engagement.quiet.rate) {
    findings.push(
      `With ${ENGAGED} or more calls, visits or messages, ${pct(engagement.engaged.rate)} are won; with fewer, ${pct(engagement.quiet.rate)}.`,
    );
  }
  if (days.won !== null && days.lost !== null) {
    findings.push(
      `Won ${words.deals} closed in ${days.won} days on average; lost ones took ${days.lost}.`,
    );
  }
  if (stall) {
    findings.push(
      `Lost ${words.deals} sat longest in ${stall.stage}, ${stall.lostDays} days on average${stall.wonDays !== null ? ` against ${stall.wonDays} for won ones` : ""}.`,
    );
  }
  if (lossReasons[0]) {
    findings.push(
      `The most common reason for losing is ${lossReasons[0].reason} (${lossReasons[0].count} of ${lost.length}).`,
    );
  }
  return { enough: true, overall, groups, sources, engagement, days, stall, lossReasons, findings };
}

/** Brutus's wording, kept only when every name and number in it is in the findings. */
export function acceptWinLoss(reply: string, findings: readonly string[]): Accepted {
  return checkFacts(reply, {
    texts: [...findings],
    numbers: [],
    ownProducts: [],
    catalogue: [],
    limits: { maxChars: 420, maxSentences: 4 },
  });
}

export function winLossPrompt(findings: readonly string[], kind: string): string {
  return [
    `Explain to the manager of a ${kind.toLowerCase()} why their deals are won and lost, in two to four plain sentences, with what to do about it.`,
    "Use only these findings. Do not add numbers, names or reasons that are not here.",
    ...findings.map((f) => `- ${f}`),
  ].join("\n");
}
