# Vertical Sales Index (VSI) & Dashboards Spec

## Sectors (seed)

Banking & Finance · Mining · Telecoms & ISPs · Government & Parastatal · NGO & Development · Retail & FMCG · Energy & Utilities · Education & Health

## VSI definitions

| Metric           | Formula                                                  |
| ---------------- | -------------------------------------------------------- |
| Sector ARR       | Σ active subscription annual value, by account sector    |
| Sector pipeline  | Σ weighted value of open opportunities                   |
| Growth QoQ / YoY | (ARR now – ARR prior period) / ARR prior                 |
| VSI rank         | Sort by ARR; show movement vs last quarter (↑↓)          |
| Penetration      | Accounts with ≥1 subscription / total accounts in sector |
| Whitespace value | Σ recommended products × list price (unsold)             |

## Executive dashboard (route `/dashboard`)

1. KPI strip: Total ARR · Weighted pipeline · Forecast this quarter (Commit/Best) · Win rate · Avg deal cycle
2. Forecast chart: monthly bars, commit vs best case vs closed
3. VSI table: sector, ARR, growth, pipeline, rank movement, penetration → click = sector drilldown
4. Top 10 accounts by ARR, with grade badge of their biggest open deal
5. Insights feed (auto-generated, see recommender spec)
6. Engagement → conversion mini-chart: win rate for deals with DC tour vs without

## Forecast definitions

Used by the KPI strip and the forecast chart. An opportunity belongs to the month of its
`closeDate`.

| Series    | Formula                                                                   |
| --------- | ------------------------------------------------------------------------- |
| Closed    | Σ amount of opportunities in the won stage                                |
| Commit    | Σ weighted value of open opportunities graded Gold or Platinum            |
| Best case | Σ weighted value of all open opportunities (so commit ≤ best case, TC-53) |
| Win rate  | Won / (Won + Lost), by count, over the last 12 months                     |

Weighted value is the scoring spec's `weighted_value`.

## Targets and attainment (E17-03)

A MANAGER or ADMIN sets a target per rep for a calendar month or quarter, in ngwee (per team once
teams exist, E18-02). The Forecast page shows, for the chosen period, per rep and in total, using
the forecast definitions above for deals whose `closeDate` falls in the period:

| Figure     | Formula                                                                      |
| ---------- | ---------------------------------------------------------------------------- |
| Target     | The rep's target for exactly that period; "No target set" when there is none |
| Closed     | Σ amount at Closed Won                                                       |
| Attainment | Closed ÷ target; shown as a dash for a zero target                           |
| Gap        | max(0, target − closed)                                                      |
| Coverage   | Best case ÷ gap (open weighted value over what is left); a dash once met     |

**On-track rule.** With target `T`, closed `C`, commit `M` and best case `B`:

| Status   | When                           |
| -------- | ------------------------------ |
| Hit      | `C ≥ T` (a zero target is hit) |
| On track | `C + M ≥ T`                    |
| At risk  | `C + B ≥ T`                    |
| Behind   | otherwise                      |

The total line adds the reps up; its target is the sum of the targets that are set. A rep sees
their own row. The sales dashboard's leaderboard shows each rep's closed value this quarter as a
share of their quarter target, or "No target set".
Stages are the organisation's own list (scoring spec, "Stages"): an open opportunity is one in
any stage other than won and lost, and nothing here names a particular open stage. Sector
pipeline, the weighted pipeline, commit and best case therefore work unchanged for any stage
list.

## Sales dashboard (`/dashboard/sales`)

Pipeline by stage (count, value, weighted), conversion funnel, stale deals (>14d), grade distribution, rep leaderboard.

- **Pipeline by stage:** one row per open stage, in the organisation's order, with its own
  name; the same totals as the board's columns.
- **Conversion funnel:** the open stages in order, then won. A step counts the deals that
  reached it: a deal's current stage and every stage before it. Nothing records how far a lost
  deal got, so lost deals count at the first step only. Each step after the first shows its
  share of the step before.

## Sector drilldown (`/forecast/vsi/[sector]`)

Accounts in sector, ARR trend, product mix, top opportunities, whitespace matrix for the sector.

## Charting

Recharts; single colour palette from design system; every chart has a title, unit, and a "what this means" tooltip.
