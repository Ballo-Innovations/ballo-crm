# Git Workflow

## Branches

| Branch  | Deploys to | Receives                                  | Merge style  |
| ------- | ---------- | ----------------------------------------- | ------------ |
| `dev`   | dev        | batch branches                            | merge commit |
| `stage` | stage      | `dev`, by promotion PR                    | merge commit |
| `main`  | prod       | `stage`, by promotion PR; urgent hotfixes | merge commit |

- Work goes in batches: a group of related tickets on one branch from `dev`, `batch/<slug>`,
  one commit per ticket (its conventional commit message names the ticket), one PR per batch.
  A lone urgent fix may still use its own `fix/<slug>` branch.
- All three long-lived branches are protected: pull request required; no direct or force pushes.
  There is no CI, so nothing checks a PR for you: the author runs `pnpm verify` (below). An
  approval is not required, because the deadline is close: the author may merge their own PR
  once `pnpm verify` is green on the rebased branch and they have read the whole diff. Ask for a review anyway when
  the change touches `prisma/schema.prisma`, `src/lib/`, scoring, auth or `deploy/`.
- **Promotion:** Dev C opens `dev` → `stage` at the end of each day once dev is healthy.
  `stage` → `main` happens after the QA checklist passes on stage, and needs the prod approver.
  Promotion PRs use a merge commit, never squash, so the three branches keep the same history.
- **Hotfix:** branch `fix/<slug>` from `main`, PR to `main`, then merge `main` back into `stage`
  and `dev` the same day.

## Commits and PRs

- Conventional commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`). Each ticket's
  commit on the batch branch names it: `feat(pipeline): kanban weighted totals (E1-04)`.
- PR template: what / why / screenshot / ticket / test notes.
- Add a line to `CHANGELOG.md` under `[Unreleased]`.

## Day to day without CI

There are no CI runs, so every check happens on your laptop before the merge. What broke dev
before was a merge nobody had tested; these steps exist to stop that.

1. **Start from fresh dev:** `git fetch origin && git switch -c batch/<slug> origin/dev`, then
   work the group's tickets on it one by one, a commit each, with the fast checks (`git push`
   and `pnpm verify`, sized to the change) after each.
   Work in your own worktree if others share the checkout.
2. **Sync often:** at least daily, and always before opening and before merging a PR:
   `git fetch origin && git rebase origin/dev` (or `git merge origin/dev` once others have
   pulled your branch). Small, frequent syncs keep conflicts small.
3. **Conflicts:**
   - Read both sides. Keep both when they are independent (most `CHANGELOG.md` and docs ones).
   - Code: keep the intent of both, then run the gate again; a clean-looking merge can still
     break.
   - `pnpm-lock.yaml`: never hand-edit. Take dev's side, then `pnpm install` to regenerate it.
   - Prisma migrations: keep both folders, then `pnpm db:migrate` locally to see they apply.
4. **The gate:**
   - `git push` runs the fast part (lint, typecheck, unit tests) through the pre-push hook. A
     work-in-progress push to your own branch may skip it with `--no-verify`.
   - `pnpm verify` is the gate for a PR, sized to the change: lint, typecheck, the unit and
     integration tests whose imports reach a changed file (`vitest --changed`), and only the
     Playwright specs the change touches, against a production build.
     `scripts/e2e-affected.sh` picks them: a changed spec, the specs that open a changed screen
     or a screen backed by a changed module, and a broad sweep (smoke, layout, 390px, auth) when
     shared code changes (components, lib, schema, dependencies, e2e helpers). Docs and
     test-only changes run no e2e. It needs the local database (`docker compose up`). Paste its
     last line ("Verified <sha>: ... all green.") into the PR description.
   - `pnpm verify --full` runs everything CI used to: unit tests with the coverage floor,
     integration tests, build and the whole e2e suite. Run it on dev before a stage deploy, and
     for a change you cannot size (a big refactor, a dependency upgrade).
   - `pnpm verify --no-e2e` is `--full` without Playwright.
   - `pnpm verify --server` runs the same gate without loading your laptop: lint, typecheck,
     unit, integration tests and the build run on the dev/stage host in throwaway containers;
     then the host serves that build with a fresh, minimally seeded database, and only
     Playwright's browser runs on your machine, through an SSH tunnel. Add `--no-e2e` or
     `--fast` as above. It checks the last commit, so commit first. Needs SSH to the host (the
     root alias, or your team key with `DEPLOY_SSH=crm-<name>@<host> DEPLOY_CMD=""`) and local
     ports 13100 and 13101 free. It is sized like the local default (fast checks on the host,
     then only the affected specs); add `--full` for the whole gate. With
     `BALLOCRM_VERIFY=server` in your shell the pre-push hook
     runs its fast check on the host too.
   - `pnpm verify:host` runs the whole gate, e2e included, on the host, detached from your
     laptop (`ballocrm dev verify-bg`, followed with `verify-status`): a stalled laptop or a
     dropped SSH session does not stop it. Use it when the laptop is too busy even for a browser.
5. **Merging:** when the batch's tickets are done, rebase on dev, run the full gate once
   (`pnpm verify --full`, or `pnpm verify:host` to keep it off the laptop), read the whole diff,
   then merge the PR with a merge commit so each ticket keeps its own commit on dev. Never merge with `[skip ci]` or "tests pass on my branch" from
   before the rebase. After merging, pull dev and spend a minute in the app.
6. **Deploying:** before a stage deploy, run `pnpm verify --full` (or `pnpm verify:host`) on the
   dev commit you are promoting. Deploy with `pnpm deploy:env dev|stage [ref]` from a checkout
   (it builds the images on the host and checks `/api/v1/health`). See `docs/07-dev-setup/environments-and-deployment.md`.

## Database

- Migrations: only via `prisma migrate dev --name <slug>`; never edit a committed migration.
  Deployed environments only ever run `prisma migrate deploy`.
- Seed: `pnpm db:seed --reset` must always work on a fresh DB. It is blocked on prod.

## Release

- Freeze: 24h before submission only `fix:` commits with a second reviewer.
- Tag the submission commit on `main` as `v1.0-hackathon`.
