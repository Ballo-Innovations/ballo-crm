# Pricing spec (E15-03)

How a quote line is priced from the catalogue. The code is `priceQuoteLine` and `priceQuote`
in `src/modules/pricing/service.ts`; every worked example below is a unit test there. The
cross-sell recommender's estimated value keeps its own spec (`04-cross-sell-recommender-spec.md`).

## Inputs

- A product's **list price** is per unit per year, in integer ngwee.
- A line has a **quantity** (whole units, at least 1) and a **term** in months (1 to 120).
- A product may have one **setup fee** (one-off, ngwee), charged once per line.
- A product may have at most one active rule of each kind:

| Kind     | Settings                                            | What it does                                                                           |
| -------- | --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `TIER`   | Tiers of `minQty` and `unitPrice`, `minQty` rising  | The unit price for the line's quantity: the tier with the highest `minQty` reached     |
| `TERM`   | Steps of `minMonths` and a discount in basis points | A percentage off for a long enough term: the step with the highest `minMonths` reached |
| `VOLUME` | `minTotal` (ngwee) and a discount in basis points   | A percentage off when the line, after the rules above, reaches `minTotal`              |
| `BUNDLE` | `withCodes` (other products) and basis points       | A percentage off when every named product is also on the quote                         |

A basis point is 1/100 of a percent: 500 is 5%.

## Order and rounding

1. **List total** = list price x quantity x term months / 12.
2. **Tier**: the same sum with the tier's unit price; the difference is the tier discount.
3. **Term**, then **volume**, then **bundle**: each takes its percentage off the amount left after
   the step before.
4. **Manual discount** (ngwee, typed by the rep on the quote) comes off last and never takes the
   line below zero.
5. **Setup fee** is added.

**Rounding:** every amount is rounded to the nearest ngwee at the step that makes it, halves
rounded up. A rule that takes nothing off is not listed.

**Quote totals:** list total, discounts and setup fees are each the sum of the lines', and the
quote total is the sum of the line totals, so the total always equals the lines.

## Worked examples

The catalogue for the examples (fictional): **Fibre** at K120,000 a unit a year with a K5,000
setup fee; **Voice** at K18,000 a year, no setup fee; **SMS Pack** at K9,999.99 a year.

Fibre's rules: tiers 1+ at K120,000, 5+ at K108,000, 10+ at K96,000; term 24+ months 5%,
36+ months 10%; volume 3% from K1,000,000; bundle 5% with Voice. SMS Pack's rule: term 12+ months 5%.

1. **Fibre, 1 unit, 12 months.** List K120,000. No rule takes anything off. Plus setup K5,000.
   **Line total K125,000.**
2. **Fibre, 5 units, 12 months.** List K600,000. Tier 5+ at K108,000: K540,000 (K60,000 off).
   Plus setup. **Line total K545,000.**
3. **Fibre, 10 units, 36 months.** List K3,600,000. Tier 10+ at K96,000: K2,880,000 (K720,000
   off). Term 36+: 10% of K2,880,000 = K288,000 off, K2,592,000. Volume 3% of K2,592,000 =
   K77,760 off, K2,514,240. Plus setup. **Line total K2,519,240.**
4. **Fibre, 1 unit, 12 months, with Voice on the quote.** Fibre: K120,000, bundle 5% = K6,000
   off, K114,000, plus setup, K119,000. Voice: K18,000. **Quote total K137,000.**
5. **Fibre, 7 units, 30 months, K1,000 manual discount.** List K2,100,000. Tier 5+ at K108,000:
   K1,890,000 (K210,000 off). Term 24+: 5% = K94,500 off, K1,795,500. Volume 3% = K53,865 off,
   K1,741,635. Manual K1,000 off, K1,740,635. Plus setup. **Line total K1,745,635.**
6. **Rounding: SMS Pack, 1 unit, 13 months.** List 999,999 ngwee x 13 / 12 = 1,083,332.25,
   rounded to **1,083,332 ngwee**. Term 12+: 5% = 54,166.6, rounded to 54,167 off.
   **Line total 1,029,165 ngwee (K10,291.65).**
