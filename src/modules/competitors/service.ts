// competitors module - named competitors and battlecards (E15-07). Pure rules: the scoring
// flag a deal's named competitors give, and win rates with and without each competitor.

/**
 * A deal has a competitor present when any is named. This is the only way the flag is set once
 * competitors are named, so the scoring spec (E4-01) and its worked example are unchanged.
 */
export function competitorPresentFor(named: readonly string[]): boolean {
  return named.length > 0;
}

export type ClosedDeal = { won: boolean; competitorIds: readonly string[] };

export type WinRate = { won: number; closed: number; rate: number | null };

/** Won over closed; null when nothing closed (shown as a dash, never as 0%). */
export function winRate(deals: readonly ClosedDeal[]): WinRate {
  const won = deals.filter((d) => d.won).length;
  return { won, closed: deals.length, rate: deals.length ? won / deals.length : null };
}

export type CompetitorWinRate = {
  id: string;
  name: string;
  with: WinRate;
  without: WinRate;
};

/**
 * For each competitor: the win rate of closed deals that named it, and of closed deals that did
 * not. Sorted by how many deals named it, then by name.
 */
export function competitorWinRates(
  competitors: readonly { id: string; name: string }[],
  deals: readonly ClosedDeal[],
): CompetitorWinRate[] {
  return competitors
    .map((c) => ({
      id: c.id,
      name: c.name,
      with: winRate(deals.filter((d) => d.competitorIds.includes(c.id))),
      without: winRate(deals.filter((d) => !d.competitorIds.includes(c.id))),
    }))
    .sort((a, b) => b.with.closed - a.with.closed || a.name.localeCompare(b.name));
}

/** "42%" or a dash. */
export function rateLabel(r: WinRate): string {
  return r.rate === null ? "-" : `${Math.round(r.rate * 100)}%`;
}

const DAY = 86_400_000;

/** The date range for win rates: as given (YYYY-MM-DD), else the last 365 days to today. */
export function winRateRange(
  raw: { from?: string; to?: string },
  now: Date,
): { from: Date; to: Date; fromIso: string; toIso: string } {
  const day = (s?: string) =>
    s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
      ? new Date(`${s}T00:00:00Z`)
      : null;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  let to = day(raw.to) ?? today;
  let from = day(raw.from) ?? new Date(to.getTime() - 365 * DAY);
  if (from > to) [from, to] = [to, from];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  // `to` is inclusive: deals closing at any time that day count.
  return { from, to: new Date(to.getTime() + DAY - 1), fromIso: iso(from), toIso: iso(to) };
}

/** A closed deal as the head to head reads it: its account's sector and why it was lost. */
export type HeadToHeadDeal = ClosedDeal & { sector: string; lostReason: string | null };

export type HeadToHead = {
  met: WinRate;
  /** Our win rate against the competitor in each sector it was met in; most deals first. */
  bySector: (WinRate & { sector: string })[];
  /** The most common recorded reason for deals lost with it in the running; null if none. */
  topLossReason: { reason: string; count: number } | null;
};

/** The competitor named on the most closed deals (ties by id); null when none was named. */
export function topCompetitorId(deals: readonly ClosedDeal[]): string | null {
  const met = new Map<string, number>();
  for (const d of deals) for (const id of d.competitorIds) met.set(id, (met.get(id) ?? 0) + 1);
  const [top] = [...met.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return top ? top[0] : null;
}

/** Our record against one competitor: deals met, won, by sector, and the top loss reason. */
export function headToHead(competitorId: string, deals: readonly HeadToHeadDeal[]): HeadToHead {
  const mine = deals.filter((d) => d.competitorIds.includes(competitorId));
  const sectors = [...new Set(mine.map((d) => d.sector))];
  const bySector = sectors
    .map((sector) => ({ sector, ...winRate(mine.filter((d) => d.sector === sector)) }))
    .sort((a, b) => b.closed - a.closed || a.sector.localeCompare(b.sector));
  const reasons = new Map<string, number>();
  for (const d of mine) {
    const r = d.lostReason?.trim();
    if (!d.won && r) reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  const [top] = [...reasons.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    met: winRate(mine),
    bySector,
    topLossReason: top ? { reason: top[0], count: top[1] } : null,
  };
}
