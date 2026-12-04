---
name: pre-pr
description: Check a BalloCRM branch before opening a pull request. Use when asked to open a PR, finish a ticket or check that work is ready for review.
---

# Before opening a PR

1. Run `pnpm verify` after each ticket (lint, typecheck, the unit and integration tests the
   change reaches) and `pnpm verify --full` once the batch is done (or either with `--server`).
   There is no e2e suite: do not run `pnpm test:e2e`. Report failures with their output; do
   not open the PR while any fails. If the database is not available locally, say so plainly
   instead of skipping silently.
2. Check the tests against `docs/05-qa/01-test-strategy.md`:
   - List every acceptance criterion of the ticket with the test that proves it. A criterion
     with no test blocks the PR (or is marked "manual" with how it was checked).
   - A new or changed screen is walked as a real user in the running app at desktop and 390px
     (sign in, reach it through the menu, click, type, submit, reload, empty and wrong input),
     and the screenshots are looked at and kept for the PR. No e2e spec.
   - A bug fix has a test that fails without the fix.
   - `git diff dev -- '*.test.ts' '*.spec.ts'`: any existing test that was edited, skipped or
     deleted, or any lowered threshold, is reported to the developer with the reason. Never
     hide it.
3. Check the diff against `docs/04-delivery/04-definition-of-done.md`: zod + `requireRole` +
   `withAudit` on every mutating action, unit tests for `service.ts` logic, loading / empty /
   error states, 390px layout, seed data.
4. Check the diff touches only the ticket's module, and has no `any`, no `console.log`, no
   secrets and no edited committed migration.
5. Add a line under `[Unreleased]` in `CHANGELOG.md`.
6. Open the PR against `dev` (never `stage` or `main`) using the PR template: what, why,
   ticket ID, the acceptance-criteria-to-test table, screenshots for UI changes, test notes. Once the local checks pass (there is no CI) the batch may be merged into `dev`
   with a merge commit.
