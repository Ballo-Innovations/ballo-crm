#!/usr/bin/env bash
# The local gate that replaces CI (there are no CI runs; see docs/04-delivery/05-git-workflow.md).
#   pnpm verify          # everything CI used to run: lint, typecheck, unit + coverage,
#                        # integration, build, e2e
#   pnpm verify --fast   # lint, typecheck, unit tests (what the pre-push hook runs)
#   pnpm verify --no-e2e # everything except Playwright, for a quick pre-merge re-check
# Integration and e2e tests need the local database (DATABASE_URL in .env, `docker compose up`).
# Ends with a line to paste into the PR description.
set -euo pipefail

mode="full"
case "${1:-}" in
  --fast) mode="fast" ;;
  --no-e2e) mode="no-e2e" ;;
  "") ;;
  *) echo "usage: pnpm verify [--fast|--no-e2e]" >&2; exit 1 ;;
esac

sha="$(git rev-parse --short HEAD)"
dirty=""
git diff --quiet HEAD || dirty=" (with uncommitted changes)"

# Warn when the branch is behind dev: what passes here may not pass once merged.
if [ "$mode" != "fast" ] && git fetch --quiet origin dev 2>/dev/null; then
  behind="$(git rev-list --count HEAD..origin/dev)"
  if [ "$behind" -gt 0 ]; then
    echo "warning: this branch is $behind commit(s) behind origin/dev. Rebase first:"
    echo "  git fetch origin && git rebase origin/dev"
  fi
fi

ran=()
step() {
  local name="$1"
  shift
  echo
  echo "==> $name"
  "$@"
  ran+=("$name")
}

# Like CI's fresh checkout: dependencies from the lockfile and a Prisma client generated from the
# current schema (postinstall), so a schema change pulled from dev cannot fail typecheck here.
step install pnpm install --frozen-lockfile
step lint pnpm lint
step typecheck pnpm typecheck
if [ "$mode" = "fast" ]; then
  step unit pnpm test
else
  step unit+coverage pnpm test:coverage
  step integration pnpm test:int
  step build pnpm build
  if [ "$mode" = "full" ]; then
    # The standalone server has no static assets; copy them the way the Dockerfile does.
    rm -rf .next/standalone/.next/static .next/standalone/public
    cp -r .next/static .next/standalone/.next/static
    cp -r public .next/standalone/public
    # CI=1 makes Playwright serve this production build (faster and closer to a deploy than
    # `pnpm dev`) with one retry; the server reads the app's settings from .env.
    set -a
    # shellcheck disable=SC1091
    [ -f .env ] && . ./.env
    set +a
    step e2e env CI=1 pnpm test:e2e
  fi
fi

echo
echo "Verified $sha$dirty: ${ran[*]} all green."
