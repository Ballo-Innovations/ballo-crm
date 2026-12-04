# System Architecture (CTO / Senior Architect)

BalloCRM is a multi-tenant SaaS: one app and one database serve many customer organisations
(ADR-005). The tenancy model is in its own section below.

## Stack (locked: see ADR-001)

- **App:** Next.js 15 (App Router) + TypeScript, server actions + REST route handlers
- **UI:** Tailwind + shadcn/ui + Recharts + TanStack Table
- **DB:** PostgreSQL 16 via Prisma
- **Auth:** Auth.js (credentials + optional Google), session-based; the JWT carries the organisation, role and team claims
- **Jobs:** Simple in-process scheduler for nightly recompute, run once per organisation; BullMQ + Redis only if time allows
- **Files:** MinIO (S3-compatible) for contract PDFs
- **PDF:** @react-pdf/renderer (contracts), pdf-lib (signature stamping)
- **LLM:** Brutus (Ballo AI hub, `POST /brutus/v1/tasks`) from server only; outputs cached in `AiArtifact`
- **Infra:** docker-compose (app, postgres, minio, mock-integrations); deployed with Docker Compose behind Traefik on our own hosts, three environments (dev, stage, prod) - see ADR-004

## Diagram

```mermaid
flowchart LR
  subgraph Client
    UI[Next.js UI<br/>Pipeline · Accounts · ABM · VSI · Contracts · Insights · Admin]
  end
  subgraph App[Next.js server]
    SA[Server Actions / REST]
    AUTH[Auth + RBAC<br/>session names one organisation]
    TEN[Tenant client<br/>tenantDb]
    AUD[Audit middleware]
    SCORE[Scoring Engine]
    REC[Recommender]
    INS[Insights Generator]
    PDF[Contract PDF + e-sign]
    ADP[Integration Adapters]
  end
  DB[(PostgreSQL)]
  S3[(MinIO)]
  LLM[Brutus AI hub]
  MOCK[Mock Integrations svc<br/>eSPF · ERP · SMS · Telephony]
  MAIL[Inbound email webhook]
  UI --> SA --> AUTH --> AUD --> TEN --> DB
  SA --> SCORE --> DB
  SA --> REC --> LLM
  REC --> DB
  INS --> DB
  PDF --> S3
  ADP --> MOCK
  MAIL --> SA
```

## Module boundaries (folder = owner)

```
src/
  app/                 routes (pipeline, accounts, abm, vsi, engagement, contracts, cims, insights, admin, api)
  modules/
    pipeline/          leads, opportunities, stages        (Dev A)
    accounts/          account 360, contacts, subscriptions (Dev A)
    abm/               committees, account plans, playbooks (Dev C)
    engagement/        events, timeline                    (Dev C)
    intelligence/      scoring, grading, recommender, insights, llm (Dev B)
    dashboards/        vsi, forecast, charts               (Dev B)
    contracts/         templates, pdf, esign, renewals     (Dev C)
    cims/              rbac, audit, api keys, data-protection (Dev A)
    integrations/      adapters + mocks                    (Dev C)
    organisations/     sign-up, memberships, switching     (ADR-005)
    onboarding/        first-run setup drafted by Brutus   (ADR-005)
    agent/             Brutus copilot tools and loop       (ADR-006)
    assist/            smart forms: defaults, suggestions, Fill with Brutus (E5-10..14)
    search/            global search
  lib/                 db, tenant-db, tenant-scope, organisation, plans, auth, audit, errors, validation
  components/ui/       shadcn
prisma/                schema, migrations, seed
mock-integrations/     tiny Express app
```

Each module exposes: `actions.ts` (server actions), `queries.ts`, `service.ts` (pure logic, unit-tested), `types.ts`.

## Tenancy model (ADR-005)

- **One database, one schema.** `Organisation` is the tenant. Every business table has an
  `organisationId` column. `User` is a person, platform-wide (unique email). `Membership` joins
  a user to an organisation and holds the `role`, `teamId` and `active` flag that used to be on
  the user. `Invite` is an emailed invitation to join (E12-13): the link `/invite/<token>` is
  public, the token (stored hashed) names the organisation, and accepting creates the
  membership (`src/modules/organisations/`).
- **One way in to the data.** Every module reads and writes through
  `tenantDb(organisationId)` (`src/lib/tenant-db.ts`), a Prisma client extension. The rule it
  applies is a pure function, `scopeArgs` in `src/lib/tenant-scope.ts`: reads, updates and
  deletes get `organisationId` in their `where`; creates are stamped with it, including records
  created inside a parent write; user lookups only see the organisation's members.
- **Plain `db` is for platform lookups only:** sign-in, sign-up, the `Organisation` and
  `Membership` tables, resolving an API key, slug or token to its organisation, and jobs that
  walk every organisation.
- **A write that skips the tenant client fails loudly.** The `organisationId` column defaults to
  the Postgres session setting `app.organisation_id`, which the app never sets, so the insert
  errors instead of landing in the wrong organisation. The seed and the e2e helper (`e2e/db.ts`)
  do set it, for the demo organisation.
- **The session names one organisation.** The JWT carries `uid`, `org`, `role` and `teamId`.
  Sign-in opens the organisation used last (`User.lastOrganisationId`). Switching rewrites the
  token on the server after reading the membership from the database (`src/auth.ts`); the
  browser cannot choose its own claims. A suspended organisation or a deactivated membership
  cannot be opened. A token with no `org` (issued before multi-tenancy) counts as signed out.
- **Requests with no session name their organisation.** An API key belongs to an organisation
  and acts with its owner's role there. Webhooks and the public enquiry form carry
  `?org=<slug>` (`src/lib/organisation.ts`). `/enquiry` without `org` writes to the organisation
  named by `PLATFORM_ORG_SLUG`.
- **The nightly job runs once per organisation** that is not suspended; one organisation's
  failure does not stop the others (`src/modules/intelligence/scheduler.ts`).
- **Per-organisation configuration:** the product catalogue (`Product.code` is unique per
  organisation) and the pipeline stages (`PipelineStage`: key, name, win probability, position;
  E12-17). Every organisation has its own rows, written by a trigger when it is created.
  `DEFAULT_STAGES` (`src/modules/pipeline/types.ts`) is only the starting list; code reads an
  organisation's stages through `getStageConfig` and never assumes an open stage exists by name.
- **Plans** are a table in code (`src/lib/plans.ts`): Starter, Growth, Enterprise, with prices
  in ngwee per user per month and seat limits of 5, 25 and none. The seat limit is checked when
  a member is added or reactivated.
- **Proof.** Each module has an `isolation.int.test.ts`; `src/lib/tenant-scope.test.ts` covers
  the scoping rule itself.
- **Not built:** Postgres row-level security as a second layer (E12-09), and the rest of the
  list at the end of ADR-005.

Why a column and not a schema or database per tenant: one migration path, one connection pool,
cheap sign-up, and dashboards stay plain SQL.

## Cross-cutting rules

- **Tenancy:** module code uses `tenantDb(user.organisationId)`, never plain `db` (see above).
- **Audit:** every write goes through `withAudit(actor, entity, before, after)`. The audit row is written in the actor's organisation; a write with no actor (webhook, public form, job) passes `organisationId`.
- **RBAC:** `requireRole(['ADMIN','MANAGER'])` at the action boundary; row-level: reps see own + team accounts. Role and team come from the membership of the organisation the session is in.
- **Validation:** zod schemas shared between server action and API route.
- **Errors:** typed `AppError` → toast in UI, JSON in API.
- **IDs:** cuid. Money in integer ngwee (ZMW × 100).
- **Time:** store UTC, display Africa/Lusaka.

## Scoring engine design

Pure function `computeScore(input: ScoreInput): ScoreResult` in `intelligence/scoring.ts`, no DB access → trivially unit-tested against the spec's worked example. A thin `recomputeOpportunity(id)` loads inputs, calls it, writes `score`, `grade`, `weightedValue`, `explanation` JSON, and appends `ScoreHistory`.

## Deployment

- `docker compose up` for local & judge-laptop fallback.
- Three environments from three branches: `dev` → dev, `stage` → stage, `main` → prod. dev and stage run on a shared dev/staging VM, prod on a separate host; each has its own Postgres and MinIO.
- GitHub Actions: lint → typecheck → unit tests → build → image to GHCR → deploy over SSH → health check.
- `api.<app host>/v1/...` is the same app's `/api/v1/...`, routed by Traefik; there is no separate backend service.
- Runbook: `docs/07-dev-setup/environments-and-deployment.md`. Decision: `adr/ADR-004-hosting-and-environments.md`.
- Seed command idempotent: `pnpm db:seed --reset`. It builds the demo organisation "Luangwa Networks" (slug `luangwa`) and the platform's own, "Ballo" (slug `ballo`).
- `PLATFORM_ORG_SLUG` (default `ballo`) names the organisation BalloCRM's own sales form writes to.
