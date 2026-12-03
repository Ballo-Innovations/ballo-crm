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
