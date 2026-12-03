# Test Strategy

All three developers code with Claude Code, so the tests are what tells us the code does what
the ticket asked rather than what the AI decided to build. The rules below apply to every ticket.

## Layers

| Layer       | Tool                           | Scope                                                          | When it runs                               | Owner                         |
| ----------- | ------------------------------ | -------------------------------------------------------------- | ------------------------------------------ | ----------------------------- |
| Unit        | Vitest (`*.test.ts`)           | `service.ts` in every module; pure helpers in `src/lib`        | Every PR (`pnpm test:coverage`)            | each dev                      |
| Integration | Vitest (`*.int.test.ts`) + DB  | server actions and queries with audit + RBAC, against Postgres | Every PR (`pnpm test:int`)                 | each dev; Dev A owns the kit  |
| End-to-end  | Playwright (`e2e/*.spec.ts`)   | each user-facing feature, at desktop and 390px                 | Every PR (`pnpm test:e2e`)                 | the dev who builds the screen |
| Manual      | Checklist (`02-test-cases.md`) | every demo beat + every role                                   | Dev C each evening on stage, all in week 3 | Dev C                         |
| Performance | Lighthouse + manual            | dashboard, kanban, account 360 on full seed                    | Week 3 (E10-06)                            | Dev A                         |
| Security    | Checklist in architecture/05   | auth, RBAC bypass attempts, token reuse                        | Week 3, and on every auth change           | Dev A                         |

## Rules

1. **Tests come from the acceptance criteria, not from the code.** Before writing code, list
   each acceptance criterion of the ticket and the test that will prove it (unit, integration
   or end-to-end). Write those tests first, from the ticket and the spec, and see them fail.
   `/start-ticket` produces this list.
2. **Every acceptance criterion has a named test.** The PR description maps each criterion to
   the test that proves it. A criterion that cannot be automated (for example "rehearsed 3
   times") says "manual" and how it was checked.
3. **End-to-end tests are written per feature, not nightly.** A ticket that adds or changes a
   screen adds or extends a Playwright spec in the same PR, covering the ticket's main path.
   The whole suite runs on every pull request and before every deploy. There is no nightly run.
   E10-04 (the full demo journey) builds on these specs; it does not replace them.
4. **Walk it in the browser before the PR.** For a UI ticket, the developer (or Claude through
   the Playwright MCP server) opens the running app, walks the ticket's main path at desktop and
   390px, and attaches screenshots to the PR.
5. **A bug fix starts with a failing test.** Reproduce the bug in a test, see it fail, then fix
   it. The test stays in the suite.
6. **Coverage floor.** Every `src/modules/**/service.ts` must keep at least 90% line, function
   and statement coverage and 80% branch coverage, per file. `pnpm test:coverage` fails below that.
7. **Scoring and recommender tests are table-driven from the spec.** A spec change requires a
   test change in the same PR.
8. **Never weaken a test to make it pass.** Do not edit, skip or delete a failing test, lower a
   threshold or loosen an assertion without checking the spec and saying so in the PR. A PR that
   changes an existing test's expectations needs a second reviewer.
9. **Tests must be able to fail.** Assert on real outcomes (values, rows written, text on
   screen). No test that only checks a function was called, that a snapshot of generated output
   matches itself, or that mocks the thing under test.
10. **Integration tests use a real database.** Do not mock Prisma. Each test creates the rows it
    needs and cleans up after itself; tests never rely on seed data or on each other.
11. **Failing checks block merge.** There is no CI: the author runs lint, typecheck, unit,
    coverage, integration, build and the affected end-to-end specs locally before merging.
    Each test file builds its own organisation with `createTestOrg(TAG)` (`src/test/tenant.ts`),
    makes its users with `org.user(...)`, writes through `org.db` (the tenant client, so rows
    are stamped and filtered exactly as in the app) and calls `org.remove()` in `afterAll`.
12. **CI blocks merge** on lint, typecheck, unit, coverage, integration, build or end-to-end
    failures.

## Tenant isolation (ADR-005)

One organisation must never read or change another's data. That rests on every query being
scoped, so it is proven by tests, not by review.

1. **The scoping rule is unit-tested.** `src/lib/tenant-scope.test.ts` covers `scopeArgs`: the
   filter on reads, updates and deletes, the stamp on creates and nested creates, that a caller
   naming another organisation cannot widen the filter, and that user reads see only members.
2. **Every module keeps an `isolation.int.test.ts`.** It builds the same data in two
   organisations (the second must hold real rows, so there is something to leak) and shows, for
   every query and mutation of the module, that organisation A gets an empty list or null for
   B's rows, that a write by id answers NOT_FOUND, and that B's rows are unchanged at the end.
3. **A new query or mutation extends that file in the same PR.** A module that gains data
   access gains the file.
4. **Same values on both sides.** Use the same email, phone, product code or message id in both
   organisations where the feature matches on it; that is where leaks hide.
5. **Entry points with no session are tested too:** an API key resolves to its own
   organisation; a webhook with an unknown or missing `?org=` is answered 401 and writes
   nothing; the nightly job for A touches A only.
6. **Sign-up, switching, seat limit and onboarding** are covered by
   `src/modules/organisations/signup.int.test.ts`,
   `src/modules/onboarding/onboarding.int.test.ts` and `src/lib/auth-session.test.ts`.
7. **End-to-end specs run in the seeded demo organisation.** They import the database client
   from `e2e/db.ts`, which sets the session setting that stamps their rows with the demo
   organisation, and use its `withRole` and `demoMembership` helpers where a spec needs a
   user's role or team. A spec never creates a `PrismaClient` of its own.

## AI features (Brutus narratives and one-liners)

The scores, grades, recommendations and probabilities are deterministic and are tested like any
other `service.ts`. Brutus only writes the words around them (ADR-002). These rules cover that
text: recommendation narratives (E5-02), Focus List one-liners (E5-04) and the seeded cache
(E10-02).

1. **No live AI in tests.** Unit, integration and end-to-end tests never call Brutus. The client
   in `src/lib/llm.ts` takes its transport as a parameter, and tests pass a fake that returns a
   fixed reply, an error, a timeout or an empty body. Tests never use `BRUTUS_API_KEY`.
2. **The prompt is built by a pure function and tested.** It contains only facts from the rule
   engine output (account name, products, probability, reasons) and asks for one or two
   sentences. Test that every fact is present and that nothing else from the account (contacts'
   personal data, other accounts) is included.
3. **Every reply is checked before it is shown or cached.** A pure `acceptNarrative(reply,
facts)` rejects a reply that is empty, longer than 300 characters or three sentences, contains
   a percentage or currency amount that is not in the facts, or names a product that is not in
   the facts. A rejected reply falls back to the template. This is what stops an invented number
   reaching the demo. Unit-test each rejection with a table of bad replies.
4. **Failure always falls back, never hangs or throws.** Key unset, HTTP error, timeout (5 s),
   malformed JSON and a rejected reply each return the template text, write nothing to
   `AiArtifact`, and log a warning. One test per case.
5. **Cache behaviour is tested.** The cache key is the artifact kind plus a hash of the prompt.
   Same inputs: the second call makes no request. Changed inputs (new probability or reason):
   a new request. "Regenerate" bypasses the cache and replaces the row. Integration-test these
   against the database.
6. **The template fallback is tested as a product feature.** It is what users see if Brutus is
   down, so it must read well: test its exact text for a sample recommendation and one-liner.
7. **The demo runs on cached text.** The seed (E10-02) fills `AiArtifact` for every
   recommendation and Focus List row the demo script shows, using the template if Brutus is not
   reachable. An end-to-end test with Brutus unreachable checks those screens show text and no
   error (TC-43, TC-83).
8. **The onboarding draft follows the same rules.** Brutus's reply is JSON, checked by the pure
   `acceptSetupReply` against the schema a person's own entries must pass; anything else gives
   the standard template. Tests pass a fake transport; the cache is per organisation.
9. **A person reads the real output once.** Before the feature freeze, Dev B generates
   narratives with the real Brutus for ten seeded accounts, reads each against its facts, and
   records the result in the E5-02 PR or in the QA notes. Anything wrong becomes a new rejection
   rule in rule 3, with a test.
10. **Extraction and classification follow the same rules (E13-06).** `extractStructured` and
    `classifyText` take the fake Brutus from `src/lib/fake-brutus.ts`; no test calls the real one.
    The pure `acceptExtraction` keeps a value only when it is in the source text with its quote,
    and every failure returns null so the caller's rules decide. The labelled sets in
    `src/modules/leadgen/ai-fixtures/` (20 or more examples per reader, triage in English, Bemba
    and Nyanja) and the injection fixtures run as unit tests against recorded replies;
    `scripts/ai-eval.ts` runs them against live Brutus for precision and recall, by hand only.

## Commands

| Command              | What it runs                                                            |
| -------------------- | ----------------------------------------------------------------------- |
| `pnpm test`          | Unit tests                                                              |
| `pnpm test:coverage` | Unit tests with the coverage floor (run before every merge)             |
| `pnpm test:int`      | Integration tests; needs `docker compose up -d db` and `pnpm db:deploy` |
| `pnpm test:e2e`      | Playwright; starts `pnpm dev` itself, or set `E2E_BASE_URL`             |

First time on a machine: `pnpm exec playwright install chromium`.

## Where tests live

- Unit: next to the file, `service.test.ts`.
- Integration: next to the file, `actions.int.test.ts` or `queries.int.test.ts`; tenant
  isolation in `isolation.int.test.ts`, one per module. The test organisation helper is
  `src/test/tenant.ts`.
- End-to-end: `e2e/<module>.spec.ts`, one file per module, one `test` per user path. Shared
  helpers in `e2e/helpers.ts`, the database client in `e2e/db.ts`. Every spec runs twice: desktop and 390px wide.

## Bug triage

P0 = breaks a demo beat (fix today); P1 = visible but not on script; P2 = cosmetic.
