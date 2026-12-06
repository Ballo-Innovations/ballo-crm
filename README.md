# BalloCRM

**Commercial Operations & B2B CRM Intelligence Platform**, as a multi-tenant SaaS for any B2B
sales team. One place for every account, deal, contract and engagement, with an intelligence
layer that says which opportunities to work, what to sell next, and why.

A company signs up at `/signup`, gets its own organisation on a 14-day trial, sets up its
pipeline stages and product catalogue with help from Brutus (`/onboarding`) and adds its team.
Each organisation's data is kept apart from every other's. Plans are per user per month in
kwacha (`/pricing`): Starter K450 (up to 5 users), Growth K950 (up to 25), Enterprise on
request. How tenancy works, and what is not built yet (billing, trial enforcement and more): [ADR-005](docs/02-architecture/adr/ADR-005-multi-tenancy.md).

BalloCRM began as the entry for the 2026 iHub Innovation Hackathon, Challenge 2, built for
Infratel, the first customer and design partner. The seven goals of that challenge still define
what the product delivers for each organisation.

**What we are solving and how we measure it:**
[docs/01-product/00-goals-and-success-metrics.md](docs/01-product/00-goals-and-success-metrics.md).

> Status: the hackathon submission (epics E0 to E11) closed on 29 November 2026. The SaaS
> foundations (epic E12) are built except E12-09 (Postgres row-level security). Any industry
> (epic E20, ADR-007) is built: each organisation works in its own words, set up by Brutus. The
> lead engine's core (E13-01 to E13-09, E13-45, E13-46) is built; its individual sources are
> open. Tickets:
> [docs/04-delivery/03-tickets.csv](docs/04-delivery/03-tickets.csv). History:
> [CHANGELOG.md](CHANGELOG.md).

The kit calls the product "Compass"; it is the same product as BalloCRM.

## Stack

Next.js 15 (App Router) · TypeScript strict · Tailwind + shadcn/ui · Prisma + PostgreSQL 16 ·
Auth.js · Recharts · dnd-kit · @react-pdf/renderer + pdf-lib · MinIO (S3) · Vitest · Playwright ·
pnpm. Rationale: [ADR-001](docs/02-architecture/adr/ADR-001-stack.md).

## Getting started

Prerequisites: Node.js 22+, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d db minio mock-integrations   # backing services
pnpm db:migrate           # apply the migrations
pnpm db:seed --reset      # the demo organisation "Luangwa Networks" and the platform's own, "Ballo"
pnpm dev                  # http://localhost:3000
```

Sign in as `admin@compass.zm` (password in `docs/05-qa/03-demo-data-seed-spec.md`), or create
your own organisation at http://localhost:3000/signup.

To run the whole stack in containers instead (db, MinIO, mock-integrations, migrations and seed,
then the app on http://localhost:3000), run `docker compose up` after `cp .env.example .env`.
Every service has a healthcheck; `docker compose ps` should show them all as healthy.

Then: branch from `dev`, pick your ticket and open pull requests against `dev`. The full list is
in [docs/07-dev-setup/day-0-checklist.md](docs/07-dev-setup/day-0-checklist.md).

Other commands: `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm test:int` · `pnpm test:e2e` ·
`pnpm build` · `pnpm db:studio`. Testing rules: `docs/05-qa/01-test-strategy.md`.

## Environments

| Environment | Branch  | URL                                               |
| ----------- | ------- | ------------------------------------------------- |
| dev         | `dev`   | https://dev-hackerthon-crm.balloinnovations.com   |
| stage       | `stage` | https://stage-hackerthon-crm.balloinnovations.com |
| prod        | `main`  | https://hackerthon-crm.balloinnovations.com       |

The REST API of each environment is on `api.<host>/v1`. These are the planned addresses; none is
live yet. Setup and runbook:
[docs/07-dev-setup/environments-and-deployment.md](docs/07-dev-setup/environments-and-deployment.md).

## Layout

```
src/
  app/              routes: / (landing), /pricing, /signup, /login, /onboarding, /enquiry and
                    the 9 module routes under (app)/
  modules/          one folder per module, each with actions / queries / service / types
  lib/              db, tenant-db (the per-organisation database client), plans, auth, audit,
                    errors, env, money, llm, site nav
  components/ui/    shadcn primitives
prisma/             schema.prisma, seed.ts, seed/*.json
mock-integrations/  mock SMS / telephony / ERP / eSPF / email service (Express, port 4100)
deploy/             compose file, deploy and backup scripts for dev / stage / prod
docs/               the project kit: specs, architecture, tickets, QA, pitch
```

Module ownership: [src/modules/README.md](src/modules/README.md).

## Docs

Start at [docs/README.md](docs/README.md). Conventions for contributors and AI agents:
[AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Proprietary - see [LICENSE](LICENSE).
