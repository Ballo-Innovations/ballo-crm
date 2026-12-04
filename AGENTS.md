# This is NOT the Next.js you know

This version has breaking changes - APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

# BalloCRM (kit codename: Compass)

## What this is

A multi-tenant B2B CRM and commercial intelligence SaaS: any B2B sales team signs up, gets its
own organisation and works in it (ADR-005). It began as the iHub Hackathon 2026, Challenge 2
entry for Infratel, whose seven goals still define the product's outcomes for every customer
organisation. The problem, the goals and how each is measured are in
`docs/01-product/00-goals-and-success-metrics.md`; every ticket names the goal it serves. Work
that serves no goal is out of scope. Specs live in `/docs` (copied from the Compass project kit, which calls the product
"Compass" - same product, our name is BalloCRM). Read `docs/01-product/01-PRD.md`,
`docs/01-product/02-scoring-and-grading-spec.md` and `docs/02-architecture/01-architecture.md`
before any non-trivial change.

## Where the context lives

| Need                                   | Read                                                |
| -------------------------------------- | --------------------------------------------------- |
| Problem, goals, metrics                | `docs/01-product/00-goals-and-success-metrics.md`   |
| Requirements and coverage              | `docs/01-product/01-PRD.md` and the specs beside it |
| Tickets (acceptance criteria and goal) | `docs/04-delivery/03-tickets.csv`                   |
| Definition of done                     | `docs/04-delivery/04-definition-of-done.md`         |
| Testing rules                          | `docs/05-qa/01-test-strategy.md`                    |
| Branches, PRs, promotion               | `docs/04-delivery/05-git-workflow.md`               |
| Team rules for AI-assisted work        | `docs/04-delivery/06-working-with-claude.md`        |
| Environments, deploys, server access   | `docs/07-dev-setup/environments-and-deployment.md`  |
| Data model, API, security              | `docs/02-architecture/`                             |
| Tenancy (organisations, isolation)     | `docs/02-architecture/adr/ADR-005-multi-tenancy.md` |
| Design system and wireframes           | `docs/03-design/`                                   |

`CLAUDE.md` imports this file, so Claude Code loads it in every session; other agents read
`AGENTS.md` directly. Shared permissions are in `.claude/settings.json`, shared skills
(`/start-ticket`, `/pre-pr`) in `.claude/skills/`, shared MCP servers in `.mcp.json`.

`docs/_archive/` holds the earlier Firebase-based plan. It is superseded - do not follow it.

## Locked design decisions (do not undo)

The owner chose these one by one. Do not
change, revert or "tidy" them unless the developer asks for exactly that in this session. If a
ticket or another branch seems to need a different colour, ask first. When resolving merge
conflicts, keep these.

- Monochrome design plus one accent: lime `--signal` `#C6F25A` with black `--signal-fg` on it,
  for the one strong element per area. No navy/blue brand colour (reverted in #75).
- Warm stone neutrals (`--main` `#F5F4F0` etc. in `src/app/globals.css` and the kit's
  `tokens.css`), not flat greys.
- Logo "Lime north" (`CompassMark`, `src/app/icon.svg`): ink ring and south needle, lime north.
- Logo motion: needle settles on load and turns with scroll in the landing header, wobbles on
  hover, spins in `LoaderPill`, `pulse` is for Brutus thinking.
- Landing headings: one word per heading in `LineShadowText` with lime stripes.
- Detail views open in a centred modal (`DockedDrawer`), not a docked side drawer.
- Self-hosted fonts (no `next/font/google`).

Source of truth: `docs/03-design/01-design-system.md`.

## Stack (do not change)

Next.js 15 App Router · TypeScript strict · Tailwind + shadcn/ui · Prisma + PostgreSQL 16 ·
Auth.js · Recharts · dnd-kit · @react-pdf/renderer + pdf-lib · MinIO (S3) · Vitest · Playwright ·
pnpm.

Only part of this is installed so far; each ticket adds what it needs from this list. Ask before
adding anything that is not on it.

## Commands

`pnpm dev` · `pnpm db:migrate` · `pnpm db:seed --reset` · `pnpm test` · `pnpm test:coverage` ·
`pnpm test:int` · `pnpm verify` · `pnpm lint` · `pnpm typecheck` · `docker compose up`

## Conventions

- Modules under `src/modules/<name>/{actions,queries,service,types}.ts`. Business logic only in
  `service.ts` as pure functions; tests next to them.
- Every mutating server action: `requireRole([...])` → zod parse → `withAudit(...)`.
- An organisation that is read-only (trial over) or suspended is stopped from writing by
  `tenantDb` and `withAudit` themselves (`src/lib/organisation-access.ts`, ADR-005 point 10):
  never check the status in a module, and never write an organisation's records through plain
  `db` outside `withAudit`. A new file that imports `@/lib/db` must be added to the list in
  `src/lib/organisation-access.test.ts`, with the reason.
- Tenancy (ADR-005). Every business row belongs to one organisation:
  - Every module query and mutation goes through `tenantDb(user.organisationId)`
    (`src/lib/tenant-db.ts`), never plain `db`. Plain `db` is only for the platform lookups:
    sign-in, sign-up, the `Organisation` and `Membership` tables themselves, resolving an API
    key, slug or token to its organisation (`src/lib/organisation.ts`, `src/lib/api-auth.ts`),
    and jobs that walk every organisation. A write that skips the tenant client fails.
  - `SessionUser` carries `organisationId`. Role, team and active live on `Membership`, not on
    `User`: the same person may hold another role in another organisation.
  - A mutation with no actor (webhook, public form, job) passes `organisationId` to `withAudit`.
  - Public routes resolve the organisation from an API key or `?org=<slug>`; never trust an
    organisation id sent by the browser.
  - Stage names, order and probabilities come from the organisation's own stage list
    (`getStageConfig`, `getStageLabels` in `src/modules/pipeline/queries.ts`); `DEFAULT_STAGES`
    is only the starting list.
  - Plans, prices and seat limits are one table in `src/lib/plans.ts`; change them only there.
- Money is integer minor units of the organisation's currency (`Organisation.currency`, default
  ZMW, so ngwee), never converted; dates UTC in DB, shown in its `Organisation.timeZone`
  (default Africa/Lusaka). Format with the organisation-aware `formatFor(locale)`
  (`src/lib/format.ts`): `useFormat()` in client components, `formatterFor(organisationId)` or
  `getOrganisationLocale` on the server; pass the locale into pure functions, never read a
  global. Calendar dates stored as UTC midnight (close dates, contract dates) use `fmt.day`.
  Typed amounts become minor units with `toMinorUnits(major, currency)`. `formatZMW` is only for
  BalloCRM's own prices, which stay in kwacha (pinned in `src/lib/money-callers.test.ts`).
- Enums come from Prisma; never string-literal a grade or role.
- Stages are not an enum: each organisation has its own list (`PipelineStage`, E12-17). A deal
  holds its stage's stable key; won and lost are always `WON_STAGE` and `LOST_STAGE`, open deals
  are filtered with `OPEN_STAGE_FILTER` / `isOpenStage`. Never assume an open stage exists by
  name: use stage position (`openStages`, `firstOpenStage`, `lastOpenStage`) and probability
  (`stageProbability`). `DefaultStage.X` is for seeds, tests and templates only.
- Sectors are not an enum: each organisation has its own list (`SectorOption`, E12-15). Records
  hold a sector's stable key (`BANKING`); show its name from the organisation's list
  (`useSectors()` / `<SectorName>` on the client, `getSectors` or a `sectorOption` select on the
  server), never a hard-coded label. Links use `sectorSlug(key)`, never a database id. Code may
  name a standard key (a recommender rule, a seed, a test); pickers and filters always offer the
  organisation's list, and writes check it with `assertSectorOffered`.
- UI: the monochrome design in `docs/03-design/01-design-system.md`. Use the built components
  first (list below); `src/components/ui/` holds shadcn primitives (dialog, select, popover,
  tabs, tooltip, inputs…) as bases to style to the kit, and `ui/button` and `ui/card` are for
  the marketing site only.
  Build from the UI kit in `docs/03-design/reference/kit/` (tokens, component CSS, live
  showcase and the shadcn variable mapping in its README); the `*-options.html` pages contain
  rejected designs and are background only. Detail views open in the centred detail modal (`DockedDrawer`), not a new
  page.
- Reuse the built components before writing new ones (all shown on `/kit`): `AppShell`,
  `CommandPalette`, `KpiCard`, `AppButton`, `Pill`, `GradeBadge`, `EntityAvatar`, `DataTable`,
  `DockedDrawer` + `useOpenParam`, and the page states in `src/components/shared/page-states.tsx`.
  Toasts only through `notify` (`src/components/feedback/notify.tsx`). Compact money with
  `fmt.moneyCompact`. Menu: Dashboard, Pipeline, Leads, Accounts, Contracts,
  Engagement, Messages, Settings (`src/lib/site.ts`); `/forecast` and `/intelligence` are
  Dashboard tabs and ABM an Accounts tab, each at its own URL, headed by `SectionHeader`. Outside the app shell: `/signup`,
  `/pricing`, `/onboarding` (and `/login`, `/enquiry`), and `/platform`, the platform admin
  console (E12-14), which is outside any organisation: `src/modules/platform/` is the only
  module that may read across organisations, behind `assertPlatformAdmin`.
- Loading, empty, error states are mandatory on every list/page.
- No `any`. No console.log in committed code.
- Never use em dashes (the long dash) anywhere: code, comments, UI copy, docs, commit messages
  or PR descriptions. Use a comma, colon, full stop or a spaced hyphen (" - ") instead.

## Testing

Full rules: `docs/05-qa/01-test-strategy.md`. In short:

- Tests come first and come from the ticket's acceptance criteria and the spec, not from the
  code. List each criterion with the test that will prove it, write the tests, see them fail,
  then write the code.
- Unit tests (`*.test.ts`) for `service.ts`; integration tests (`*.int.test.ts`) for server
  actions and queries against a real database (never mock Prisma). There is no e2e suite: do
  not write or run Playwright specs in `e2e/` as a gate. A screen is tested by walking it in
  the browser as a real user (below).
- Integration tests build their own organisation with `createTestOrg` (`src/test/tenant.ts`)
  and remove it afterwards; they never rely on the seed. Every module keeps an
  `isolation.int.test.ts` (the same data in two organisations, neither can read or change the
  other's); a new query or mutation extends it.
- A bug fix starts with a test that reproduces the bug.
- Never edit, skip or delete a test, loosen an assertion or lower a threshold to get to green.
  If a test looks wrong, check the spec and tell the developer.
- Test what was built as a real user, in the browser: every change someone can see is walked in
  the running app (sign in, navigate through the menu, click, type, submit, reload, empty and
  wrong input) at desktop and 390px, with screenshots that are looked at. Only the change that
  was built is walked, not the whole app. Audit the UI, UX and functionality along the
  way: fix what is in the change's scope, and report the other findings.
- AI text (Brutus): no live call in any test; every reply passes `acceptNarrative` (no number
  or product that is not in the rule output) or falls back to the template. See "AI features" in
  the test strategy.

## Environments & branches

- One backend: this Next.js app (server actions + REST under `/api/v1`). No separate service.
  `api.<app host>/v1/...` is a proxy route to `/api/v1/...` (ADR-004).
- `dev` → dev, `stage` → stage, `main` → prod. Branch from `dev`, open PRs against `dev`. Never
  push to or open a batch PR against `stage` or `main`. There is no CI: once the batch's
  tickets are done and the full gate passes (`pnpm verify --full`), the batch PR may be merged
  into `dev` with a merge commit, so each ticket keeps its own commit.
- Hosts are reached only through the restricted `ballocrm` command
  (`ssh crm-<name>@<host> <env> <action>`); it is the only way to touch a deployed environment.
- Deploys run directly from a checkout with `pnpm deploy:env <env> [ref]` (`scripts/deploy.sh`),
  never through GitHub Actions: it builds on the host and runs `ballocrm build/sync/deploy`.
  Agents may deploy dev and stage this way without asking. Do not deploy prod or
  change `deploy/` unless the developer asks for exactly that in this session.
- Agents may SSH to **dev and stage** without asking, as the developer's own `crm-<name>` account,
  and run `ballocrm dev|stage <action>` (status, health, logs, migrate, seed, backup, restart,
  rollback); say afterwards what ran. Still ask first for anything on prod, and for
  `stage seed --reset` (run `stage backup` before it). Never use another person's key.
- Deployed databases only get `prisma migrate deploy`. Never run `db:seed --reset` or
  `prisma migrate dev` against anything but a local database. A laptop may point at the shared
  dev database through the SSH tunnel (runbook, "Using dev data from your laptop"); then it is
  read and write for app use only: create migrations with `prisma migrate dev --create-only`
  against a local database, ship them in a PR, and let the deploy apply them.
- Never read, print or commit `.env` files or secrets. New variables go in `.env.example`,
  `deploy/.env.example` and `src/lib/env.ts` together. `PLATFORM_ORG_SLUG` (default `ballo`)
  names BalloCRM's own organisation, where the "talk to sales" form (`/enquiry` without `?org=`)
  writes its leads.
- `GET /api/v1/health` must stay public.
- Runbook: `docs/07-dev-setup/environments-and-deployment.md`. Team rules for AI-assisted work:
  `docs/04-delivery/06-working-with-claude.md`.

## Scoring & recommender

Implement exactly per spec. The worked example (Negotiate, committee 0.7, engagement 60 →
58/GOLD) is a unit test and must pass. Rules and modifiers are tables, not scattered ifs. The
cross-sell rules are each organisation's own rows (`RecommendationRule`, E12-20); the spec's table
in code (`RULES`) is only the default set. Every reader passes the organisation's rules
(`loadRules`) to the engine.

## LLM

Server-only via `src/lib/llm.ts`, which calls Brutus, the Ballo AI hub (`BRUTUS_API_URL`,
`BRUTUS_API_KEY`). Every call cached in `AiArtifact`. If `BRUTUS_API_KEY` is missing or Brutus
fails or times out, return the template fallback - never throw.

## Reference repos (read-only inspiration)

`/reference/twenty`, `/reference/espocrm`, `/reference/atomic-crm` may be cloned locally
(gitignored). Use them to understand data models and UX patterns. **Never copy code from them.**
Write our own implementation.

## Definition of done

See `docs/04-delivery/04-definition-of-done.md`. Ask before adding dependencies.

## Working style

Work from `docs/04-delivery/03-tickets.csv` in batches: a group of related tickets on one batch
branch (`batch/<slug>`), one commit per ticket (`/start-ticket <id>` for each). Run the fast
checks (`git push`, `pnpm verify`) after each ticket and the full gate (`pnpm verify --full`)
once, when the group is done, then merge the batch into dev. Before starting a ticket, restate its acceptance criteria and the goal it serves. Stay inside the
ticket's module; ask before changing `prisma/schema.prisma`, `src/lib/` or `deploy/`. After
finishing, run `pnpm typecheck && pnpm test:coverage` and summarise what changed.
