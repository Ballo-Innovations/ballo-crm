# Agentic Brutus: handover (E5-09, ADR-006)

Written 2026-12-03 for the BalloCRM team. Brutus, the island copilot, now answers anything about
your own records and makes changes for you, through tools that run as you. Every change waits
for your Confirm.

## What was built

**BalloCRM (`src/modules/agent/`)**

- `tools.ts`: the tool registry. 21 read tools and 34 write tools, each wrapping an existing
  query or mutation and run as the session user, so the screens' own role checks, row filters,
  zod parsing and `withAudit` apply. `catalogFor(user)` sends Brutus only the tools the user's
  role can use; the mutation checks again when it runs. Reads return a `summary` line (the
  template answer) plus data with money already formatted (`K1.2M`), never ngwee.
- `loop.ts`: one turn. Sends Brutus's `crm-agent-turn` the message, page context (user, page,
  the open record by name if the user can see it), the last 12 turns and the catalog; runs read
  calls and returns their results as steps; turns a proposed write into a signed proposal; checks
  a reply's figures. Caps: 5 rounds, 10 tool calls, 20 s a Brutus call, 40 s a turn. Without a
  key, or on any Brutus error, timeout or unreadable decision, the E5-08 rule-based assistant
  answers. Never throws.
- `service.ts` (pure, 100% line coverage): argument coercion against the tool's parameters,
  reading Brutus's decision, `checkAgentReply` (reuses the narrative checker, now exported as
  `checkFacts`), the template answer, and proposal signing (HMAC with `AUTH_SECRET`, bound to
  user and organisation, 10 minute expiry, single use).
- `actions.ts`: `askAgentAction` and `confirmAgentWriteAction` (revalidates the tool's pages).
- `src/components/brutus/brutus-dock.tsx`: the island now uses the agent: chips for what Brutus
  checked, a confirm card (Confirm / Cancel, then Done / Cancelled / Not changed), record links,
  follow-up chips, conversation memory sent with each turn, New chat resets it, and
  `router.refresh()` after a confirmed change so the page shows it.

**Brutus (repo `brutus`, PRs #79 and #80, both merged)**

- `src/adapters/crm/crm-agent/`: the `crm-agent-turn` task: DTO, decision schema, prompt,
  service, module, evals (`evals/run-eval.ts`). Routed like `copilot-agent-turn` (Claude first
  with an Anthropic key, quality lane as backup). Flag `FEATURE_CRM_AGENT`. Documented in
  `BRUTUS_CAPABILITIES.md`.

**Docs:** ADR-006 (the new rule), ADR-002 note, ticket E5-09 in `03-tickets.csv`, architecture
module list, CHANGELOG.

## Decisions and why

1. **Tools call the module mutations with the session user, not the server actions.** The
   mutations already do role check, zod parse and audit with an explicit user, and are what the
   actions wrap; calling them avoids `revalidatePath` inside a render and keeps tests on a real
   database possible.
2. **Catalog filtered by role, and checked again at run time.** Brutus never sees a tool the user
   cannot use; a forged or stale call still hits the mutation's own check.
3. **Proposals are signed tokens, not server state.** Confirm runs exactly the call the card
   showed, only for the same user and organisation, within 10 minutes, once (an in-memory nonce
   set; fine for one app instance, see "Not finished").
4. **Confirm card text comes from BalloCRM, not the model.** `describe` resolves record names
   through the user's own filters, so the card cannot misstate what changes, and a record the
   user cannot change is refused before any card is shown (Brutus is told why).
5. **Figure check: the turn's tool results plus the user's own message.** Repeating "50,000" back
   to the user invents nothing. Day, month and year of ISO dates in results count, so "12 March
   2027" passes. One retry with the reason (`feedback`), then the template from the tools'
   summaries.
6. **Update tools take partial changes** and merge with the current record before calling the
   full-form mutation, so the model never has to resend every field.
7. **`reassign_owner`** covers deal, account and lead owners in one tool (managers and admins).
8. **Left out on purpose** (ADR-006): sign-up, switching or creating an organisation, accepting an
   invitation, password reset (they change the session); onboarding; contract signing (the
   signer's link); CSV import (needs a file); stage settings (organisation-wide form); creating a
   user or API key (a password or secret would pass through the model); exporting and erasing an
   account's data (a download and an irreversible erase).
9. **No new environment variables.** It uses `BRUTUS_API_URL`, `BRUTUS_API_KEY` and `AUTH_SECRET`.
   `fetchTransport` in `src/lib/llm.ts` is now exported for the loop.
10. **No streaming.** Server actions return one result; the island shows a stepped working status,
    then the tool-activity chips with the answer. Streaming would need a route handler; left as an
    improvement.
11. **e2e Brutus is a scripted HTTP stub** (`e2e/fake-brutus.mjs`), started by Playwright next to
    the app. It answers only the agent tests' messages and returns 503 for everything else, so
    every other spec sees the rule-based island exactly as before. Against an app started
    elsewhere (`E2E_BASE_URL`, such as `pnpm verify --server`) the agent tests are skipped unless
    `E2E_FAKE_BRUTUS` is set, because the host's e2e app has no Brutus and `deploy/` was not mine
    to change.
12. **On brutus-dev I added `FEATURE_CRM_AGENT=true`** to `/var/apps/brutus-dev/.env` (backup
    beside it) so the task answers there.

## Test results (real output)

- Unit, `npx vitest run src/modules/agent src/modules/intelligence/narrative --coverage`:
  `Test Files 2 passed (2)`, `Tests 56 passed (56)`; `service.ts` 100% lines, 98.44% branches.
- Integration against Postgres, `vitest --config vitest.int.config.ts src/modules/agent`:
  `Tests 15 passed (15)`: catalog by role; reads as the user; a rep cannot read another team's
  deal; another organisation sees nothing; writes proposed not run; Confirm runs once, audited
  with the user as actor; another user, a demoted user and an expired card are refused; reply
  retry then template; rules fallback with no key, a dropped connection, a timeout and a 500;
  round cap; every main write tool reaches its mutation.
- Host gate, `pnpm verify --server --no-e2e` on bd1f42c:
  `Verified bd1f42c: lint, typecheck, unit+coverage, integration, build all green.`
- e2e, `e2e/brutus.spec.ts` at desktop and 390 against a local dev server with the scripted
  Brutus: see the PR description for the final run.
- Brutus: `npx jest src/adapters/crm ...` 63 passed (PR #79), 22 passed for the crm-agent suite
  after #80; Brutus CI "Typecheck, build, test" passed on both PRs.
- Live eval on brutus-dev after #80 (`run-eval.js --delay 8000`): `15/17 passed (88%), minimum
85%`. The two misses: one provider error (Anthropic credit), one scorer bug (it does not
  accept a curly apostrophe in "couldn’t").

## What is deployed where

- **brutus-dev**: `deploy/main-e4019d3` (#79 and #80), healthy, `FEATURE_CRM_AGENT=true`.
- **BalloCRM dev**: see the PR description (deployed after merge with `pnpm deploy:env dev`).
- Nothing on stage or prod in either repo.

## Not finished, or worth improving

- **e2e still to run (deferred at George's request, 2026-12-03).** Merged without the final e2e
  and without re-running the host gate on the rebased commit. Last green host gate: bd1f42c
  (before the rebase). Changed since then:
  - `playwright.config.ts`: merged with dev's #162 config (production build via
    `scripts/e2e-server.sh`). The fake Brutus is now a second `webServer` entry, and the app gets
    `BRUTUS_API_URL`/`BRUTUS_API_KEY`.
  - `e2e/brutus.spec.ts`: the drawer locator (dialog by deal name, Negotiate radio checked) and
    60 s timeouts.
  - `CHANGELOG.md`: conflict resolved.

  To run later: `pnpm test:e2e e2e/brutus.spec.ts` locally (starts the fake Brutus), then the
  whole suite.

- **brutus-dev's Anthropic key has no credit** ("credit balance is too low"), so the task falls
  back to the quality lane, and Gemini Pro hits its 429 quota under load. Top up the Anthropic
  balance for reliable answers.
- **Eval scorer**: accept curly apostrophes in `replyIncludesAny` (brutus,
  `crm-agent-evals.ts`).
- **The used-proposal set is in memory**: with more than one app instance, keep it in the
  database (an `AiArtifact`-like row) so a card cannot run twice across instances.
- **Streaming**: a route handler with server-sent events would show each tool as it runs.
- **`pnpm verify --server` cannot run the agent e2e tests**: `ballocrm e2e-up` would need to start
  `e2e/fake-brutus.mjs` and pass `BRUTUS_API_URL`/`BRUTUS_API_KEY` to the app.
- **Confirm card copy after Done** still shows the question ("Move ... to Negotiate?") under a
  "Done" label; a past-tense line would read better. The reply bubble above it ("Here is the
  change. Confirm it and I will make it.") stays as written after the change is made.
- **New mutations need a tool**: ADR-006 says add one in the same PR.
