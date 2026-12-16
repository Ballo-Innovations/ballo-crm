# Demo Data Seed Spec

Realism sells. All names are fictional-but-plausible; do **not** use real company names with real data claims.

## Organisations (2)

BalloCRM is multi-tenant (ADR-005), so the seed builds organisations first.

| Organisation     | Id          | Slug      | Plan and status    | What it holds                                                                                                       |
| ---------------- | ----------- | --------- | ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Luangwa Networks | `org_demo`  | `luangwa` | Enterprise, active | The demo organisation: every account, contact, deal, product, event and contract below. Past onboarding             |
| Ballo            | `org_ballo` | `ballo`   | Enterprise, active | The platform's own organisation (`PLATFORM_ORG_SLUG`): the "talk to sales" form writes its leads here. No demo data |

- Luangwa Networks is a fictional company: connectivity, data-centre and cloud services for
  banks, mines, government and large companies. Its ids are fixed so every run and every
  environment agree.
- The second organisation exists so the organisation switcher has something to switch to and so
  isolation can be shown by hand (TC-95, TC-96): the admin is a member of both, everyone else
  of Luangwa Networks only.
- The seed writes business rows with the session setting `app.organisation_id` set to
  `org_demo`, which is what stamps them; the app itself never sets it. The end-to-end specs do
  the same through `e2e/db.ts`.
- An environment that was running before multi-tenancy also has a third organisation,
  "Infratel" (`org_infratel`), created by the migration from the data that was already there.
  `db:seed --reset` removes it with everything else.

## Users (8)

admin@compass.zm (ADMIN) · chanda@, mwaba@ (MANAGER) · mutale@, bwalya@, nkandu@, lombe@ (REP) · thandiwe@ (MARKETING) · legal@ (LEGAL). Password `Compass!2026` for all (demo only).

Teams (E18-02): Sales Zambia, with Lusaka (mutale, bwalya) and Copperbelt (nkandu, lombe) nested
below it. Sales Zambia and Lusaka have no manager, so chanda@ sees everything; mwaba@ manages
Copperbelt and sees only its reps' records and their own.

A user is a person; the role and team above are on their membership of Luangwa Networks.
admin@compass.zm also has an ADMIN membership of Ballo, and is a platform admin (E12-14: the
console at `/platform`) on local, dev and stage; the seed never sets that when `APP_ENV=prod`. Every user's last organisation is
Luangwa Networks, so sign-in lands there.

## Accounts (60): by sector

| Sector                                                                                                                                   | Count | Example names (fictional)                                                            | Tier 1 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------ | ------ |
| Banking                                                                                                                                  | 10    | Zambezi Commercial Bank, Copperbelt Savings, Kafue Microfinance                      | 3      |
| Mining                                                                                                                                   | 9     | Konkola Copper Resources, Lumwana Metals, Kalumbila Holdings                         | 3      |
| Telecoms                                                                                                                                 | 6     | ZedMobile, Lusaka Fibre Co, Northern ISP                                             | 2      |
| Government                                                                                                                               | 10    | Mwembeshi Health Directorate, Revenue Analytics Agency, Lukanga Municipal Council    | 2      |
| NGO                                                                                                                                      | 7     | Bright Futures Trust, Clean Springs Foundation, Regional Development Partners Office | 1      |
| Retail                                                                                                                                   | 7     | MegaMart Zambia, PickBuy, Lusaka Agro Supplies                                       | 1      |
| Energy                                                                                                                                   | 6     | GridLine Power Distribution, SolarZed, Kariba Power Services                         | 2      |
| Education/Health                                                                                                                         | 5     | Kalingalinga University ICT, Riverside General Hospital, Meridian College            | 0      |
| Lifecycle mix: 35 ACTIVE, 10 ONBOARDING, 10 PROSPECT, 4 AT_RISK, 1 CHURNED. Cities: Lusaka, Kitwe, Ndola, Solwezi, Livingstone, Chipata. |

## Contacts (180): 3 per account avg; Zambian names (Mutale, Chanda, Bwalya, Mwila, Nkonde, Chileshe, Zulu, Phiri, Banda, Tembo, Mwanza, Sakala); titles CIO, CFO, Head of IT, Procurement Manager, Operations Director.

## Subscriptions (110): ensure patterns the rules need: ≥12 accounts COLO-without-DRAAS, ≥10 CLOUD-without-BACKUP, ≥8 Banking/Gov FIB-without-MSEC, ≥6 multi-site FIB-without-MPLS.

## Opportunities (150): stage mix 40/35/35/25/10 won/5 lost; amounts K40k–K2.4m; close dates spread over next 2 quarters; 15% competitorPresent; 40% budgetConfirmed. Must include:

- "Zambezi Commercial Bank - DRaaS" matching the spec worked example (58/GOLD).
- ≥4 PLATINUM, ≥10 GOLD, and ≥4 Gold-or-better deals with no activity for 10+ days (for the
  insight). A "stale Platinum" deal cannot exist under the scoring spec (more than 7 days without
  activity takes a Negotiate deal below 75), so the quiet deals are Gold.
- Every seeded score, grade and weighted value is computed from the seeded facts with the scoring
  spec's formula; `prisma/seed-engine.test.ts` checks each one against the real engine. Six
  accounts have four contacts (Platinum needs all four committee roles) and six have two.

## Engagement events (600): over last 12 months; 25 DC tours, 60 demos, 40 events, rest meetings/calls/emails; tour attendees' deals have higher win rate (seed this bias so the chart tells a story).

## Contracts (25): 15 ACTIVE, 5 SIGNED, 3 SENT, 2 DRAFT; 6 ending within 90 days.

Renewals demo (`prisma/seed-renewals.ts`, added on every seed run when missing): on the first
five active accounts by name, one contract in each state the renewals page shows, dated from
the day the seed runs: lapsed 12 days ago with no renewal; 26 days left with a high case open
and nothing started; 18 days left with a draft renewal; 41 days left with the renewal out for
signature (the customer signed, Chanda Mwila has not); 77 days left and renewed. Three open
support cases (high, low, pending medium) on those accounts, keyed `source "seed"` and
`renewals-demo-1..3`. Signers use `@example.com` addresses.

Key account plans (`prisma/seed-key-accounts.ts`, added on every seed run when missing): the
first four Tier 1 and Tier 2 accounts by name get an account plan with objectives, strategy and
a playbook dated from the day the seed runs: one with a task 5 days overdue and one due in 9
days, one in progress with nothing overdue, one with every task done, and one with a task 2
days overdue and one with no date. An account that already has a plan keeps it.

## Pre-generated: recommendations (top 3 per active account), insights (~40), AI narratives cached.

The seed script itself cannot do this: it runs in the migrate image, which has no `src/`, so it
cannot run the rule engine or `src/lib/llm.ts`. The app does it straight after: the scheduler
runs the nightly job a minute after it finds seeded deals the engine has not scored (and
`docker compose up` turns the scheduler on), or an admin runs it with
`POST /api/v1/admin/jobs/nightly`. That job scores the deals, rebuilds the insights (the seeded
data gives 15 of 9 types, not about 40) and fills `Recommendation` and `AiArtifact`, with
template text when Brutus is not reachable.

## Seed script requirements

Deterministic (seeded faker), idempotent `--reset`, finishes <60s, prints summary counts.
