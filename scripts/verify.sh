#!/usr/bin/env bash
# The local gate that replaces CI (there are no CI runs; see docs/04-delivery/05-git-workflow.md).
# There is no e2e suite in the gate: a change someone can see is tested by walking it as a real
# user in the browser (docs/05-qa/01-test-strategy.md).
#   pnpm verify          # sized to the change: lint, typecheck, and the unit and integration
#                        # tests whose imports reach a changed file (vitest --changed)
#   pnpm verify --full   # lint, typecheck, unit + coverage, integration, build. Once per batch.
#   pnpm verify --fast   # lint, typecheck, unit tests (what the pre-push hook runs)
#   pnpm verify --server # the same on the dev/stage host instead of this machine: --fast by
#                        # default (`ballocrm dev verify-fast`), --full for the whole gate
#                        # (`verify-no-e2e`). Checks the last commit, so commit first.
# Set BALLOCRM_VERIFY=server in your shell to make the pre-push hook use the server as well.
# Integration tests need the local database (DATABASE_URL in .env, `docker compose up`).
# Ends with a line to paste into the PR description.
set -euo pipefail

mode="changed"
where="local"
for flag in "$@"; do
  case "$flag" in
    --full) mode="full" ;;
    --fast) mode="fast" ;;
    --server) where="server" ;;
    *) echo "usage: pnpm verify [--server] [--full|--fast]" >&2; exit 1 ;;
  esac
done

if [ "$where" = "server" ]; then
  # Same SSH settings as scripts/deploy.sh: the root alias by default; for a team key
  # (crm-<name>@host) set DEPLOY_SSH to it and DEPLOY_CMD="" (its forced command is ballocrm).
  target="${DEPLOY_SSH:-balloads_dev_staging}"
  cmd="${DEPLOY_CMD-ballocrm}"
  full="$(git rev-parse HEAD)"
  if ! git diff --quiet HEAD || [ -n "$(git ls-files --others --exclude-standard)" ]; then
    echo "warning: uncommitted changes are not sent; the server checks commit ${full:0:7} only."
  fi
  remote() { ssh -o ConnectTimeout=20 -o ServerAliveInterval=30 "$target" "${cmd:+$cmd }dev $*"; }
  action="verify-fast" checks="lint, typecheck, unit"
  if [ "$mode" = "full" ]; then
    action="verify-no-e2e" checks="lint, typecheck, unit+coverage, integration, build"
  fi
  echo "Checking $(git log --oneline -1 HEAD) on $target: $checks"
  git archive --format=tar HEAD | remote "$action" "$full"
  echo
  echo "Verified ${full:0:7}: $checks all green."
  exit 0
fi

sha="$(git rev-parse --short HEAD)"
dirty=""
git diff --quiet HEAD || dirty=" (with uncommitted changes)"

base="$(git rev-parse HEAD)"
if [ "$mode" != "fast" ] && git fetch --quiet origin dev 2>/dev/null; then
  base="$(git merge-base HEAD origin/dev)"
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

# Dependencies from the lockfile and a Prisma client generated from the current schema
# (postinstall), so a schema change pulled from dev cannot fail typecheck here.
step install pnpm install --frozen-lockfile
step lint pnpm lint
step typecheck pnpm typecheck
case "$mode" in
  fast) step unit pnpm test ;;
  changed)
    # Only the tests whose import graph reaches a changed file; the coverage floor needs the
    # whole suite, so --full checks it.
    step unit pnpm exec vitest run --changed "$base" --passWithNoTests
    step integration pnpm exec vitest run --config vitest.int.config.ts --changed "$base" --passWithNoTests
    ;;
  full)
    step unit+coverage pnpm test:coverage
    step integration pnpm test:int
    step build pnpm build
    ;;
esac

echo
echo "Verified $sha$dirty: ${ran[*]} all green."
