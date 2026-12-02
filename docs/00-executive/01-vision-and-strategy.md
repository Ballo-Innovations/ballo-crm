# Vision & Strategy (CEO)

## One sentence

A single commercial operating system for any B2B sales team: every account, deal, contract and engagement in one place, with an intelligence layer that tells reps _which_ opportunities to work, _what_ to sell them next, and _why_.

## Positioning (since ADR-005)

BalloCRM is a multi-tenant SaaS. A company signs up, gets its own organisation on a 14-day trial, sets up its pipeline stages and product catalogue with help from Brutus, and invites its team. Each organisation's data is separate from every other's.

The product was first built for one company: Infratel, for the iHub Hackathon 2026, Challenge 2. Infratel was the first customer and design partner, and the seven goals of that challenge (`01-product/00-goals-and-success-metrics.md`) are still what the product delivers for each customer organisation. The sections "Why we win", "Strategic bets" and "Success criteria" below were written for the hackathon and are kept as history; where they say "Infratel" read "the customer".

Pricing is per user per month in kwacha: Starter K450 (up to 5 users), Growth K950 (up to 25 users), Enterprise on request (unlimited users). Decision and what is built: `02-architecture/adr/ADR-005-multi-tenancy.md`.

## Product name (working)

**Compass**: Commercial Operations, Management, Pipeline, Analytics & Sales Signals. Pick a name on day 0 and never change it.

## Why we win (hackathon)

Most teams will build a generic CRM. The challenge is explicit that Infratel's pain is _fragmentation_ and _missing intelligence_. We differentiate on three things judges can see in 60 seconds:

1. **Opportunity Maturity Grading (Bronze→Platinum)** computed live from real signals, with the inputs shown.
2. **Vertical Sales Index**: revenue ranked by sector with growth trend, on the executive dashboard.
3. **Explainable cross-sell recommendations**: "Zambezi Commercial Bank uses Fibre + Colocation, attended a DC tour, hasn't bought DRaaS → 74% adoption probability."

## Strategic bets

| Bet                                 | Rationale                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build, don't integrate              | AI-assisted coding makes a focused CRM cheaper than wiring four AGPL apps together. One codebase we own and can explain.                              |
| Rules + LLM, not ML                 | No training data exists. Transparent rules earn trust; an LLM narrates. Judges reward explainability.                                                 |
| Infratel-realistic demo data        | Zambian sectors (banking, mining, telco, government, NGO), kwacha, a realistic product catalogue (fibre, colocation, cloud, DRaaS, managed security). |
| Mock internal integrations honestly | eSPF/ERP/telephony as documented adapters with a mock backend. Say so on stage.                                                                       |

## Scope guardrails

**In:** everything in the coverage matrix (`01-product/01-PRD.md`).
**In since ADR-005:** multi-tenancy (organisations, memberships, sign-up and trial, plans and seat limits, onboarding, per-organisation stage settings and product catalogue).
**Out:** native mobile app, real email sync (webhook stub only), invoicing/payments (this includes billing for BalloCRM's own plans, which is not built yet), i18n.
**Not built yet on the SaaS side** (E12 tickets): billing and payment, enforcing the trial end, emailed invitations, a platform admin console, per-organisation sectors, currency and time zone, free-form stages beyond the six, a stage settings screen after onboarding, per-organisation webhook secrets and recommendation rules, and Postgres row-level security.

## Success criteria (hackathon)

The full list of goals and metrics is in `01-product/00-goals-and-success-metrics.md`. In short:

- Our own dry-run judging panel scores ≥ 90% on `02-judging-strategy-platinum.md` 48h before submission.
- Full demo script runs in < 8 minutes with zero manual DB edits.
- Every challenge bullet maps to a visible screen or a documented adapter.
