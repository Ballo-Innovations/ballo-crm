#!/usr/bin/env bash
# The local gate that replaces CI (there are no CI runs; see docs/04-delivery/05-git-workflow.md).
#   pnpm verify          # sized to the change (the gate for a PR): lint, typecheck, the unit
#                        # and integration tests that import a changed file (vitest --changed),
#                        # and only the e2e specs the change touches (scripts/e2e-affected.sh,
#                        # against a production build). Nothing to test, nothing runs.
#   pnpm verify --full   # everything CI used to run: lint, typecheck, unit + coverage,
#                        # integration, build, the whole e2e suite. Before a stage deploy.
#   pnpm verify --fast   # lint, typecheck, unit tests (what the pre-push hook runs)
#   pnpm verify --no-e2e # --full without Playwright
#   pnpm verify --server # the full gate with the app on the dev/stage host: the checks and the
#                        # build run there (`ballocrm dev verify-no-e2e`, then `e2e-up` serves the
#                        # build with a fresh database), and only Playwright's browser runs here,
#                        # through an SSH tunnel. Checks the last commit, so commit first.
#                        # Sized like the local default; combine with --full, --fast or
#                        # --no-e2e. Everything on the host is removed after.
# Set BALLOCRM_VERIFY=server in your shell to make the pre-push hook use the server as well.
# Integration and e2e tests need the local database (DATABASE_URL in .env, `docker compose up`).
# Ends with a line to paste into the PR description.
set -euo pipefail

mode="changed"
where="local"
for flag in "$@"; do
  case "$flag" in
    --full) mode="full" ;;
    --fast) mode="fast" ;;
    --no-e2e) mode="no-e2e" ;;
    --server) where="server" ;;
    *) echo "usage: pnpm verify [--server] [--full|--fast|--no-e2e]" >&2; exit 1 ;;
  esac
done

# The specs this change needs (sized mode only); empty means no screen changed.
specs=()
if [ "$mode" = "changed" ]; then
  git fetch --quiet origin dev 2>/dev/null || true
  base="$(git merge-base HEAD origin/dev 2>/dev/null || git rev-parse HEAD)"
  head=""
  [ "$where" = "server" ] && head="HEAD" # the server only sees the last commit
  while IFS= read -r spec; do
    [ -n "$spec" ] && specs+=("$spec")
  done < <(bash scripts/e2e-affected.sh "$base" $head)
  if [ "${#specs[@]}" -gt 0 ]; then
    echo "e2e for this change: ${#specs[@]} spec(s): ${specs[*]#e2e/}"
  else
    echo "e2e for this change: none (no screen changed)"
  fi
fi

if [ "$where" = "server" ]; then
  # Same SSH settings as scripts/deploy.sh: the root alias by default; for a team key
  # (crm-<name>@host) set DEPLOY_SSH to it and DEPLOY_CMD="" (its forced command is ballocrm).
  target="${DEPLOY_SSH:-balloads_dev_staging}"
  cmd="${DEPLOY_CMD-ballocrm}"
  full="$(git rev-parse HEAD)"
  if ! git diff --quiet HEAD || [ -n "$(git ls-files --others --exclude-standard)" ]; then
    echo "warning: uncommitted changes are not sent; the server checks commit ${full:0:7} only."
  fi
  if git fetch --quiet origin dev 2>/dev/null; then
    behind="$(git rev-list --count HEAD..origin/dev)"
    [ "$behind" -eq 0 ] || echo "warning: $behind commit(s) behind origin/dev; rebase first for a fair result."
  fi
  remote() { ssh -o ConnectTimeout=20 -o ServerAliveInterval=30 "$target" "${cmd:+$cmd }dev $*"; }
  action="verify-no-e2e"
  checks="lint, typecheck, unit+coverage, integration, build"
  if [ "$mode" = "fast" ] || [ "$mode" = "changed" ]; then
    action="verify-fast" checks="lint, typecheck, unit"
  fi
  echo "Checking $(git log --oneline -1 HEAD) on $target: $checks"
  git archive --format=tar HEAD | remote "$action" "$full"
  if [ "$mode" = "full" ] || { [ "$mode" = "changed" ] && [ "${#specs[@]}" -gt 0 ]; }; then
    # e2e: the app and its database on the host, the browser here.
    for port in 13100 13101; do
      if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
        echo "port $port is in use on this machine; free it for the e2e tunnel" >&2
        exit 1
      fi
    done
    tunnel=""
    teardown() {
      [ -n "$tunnel" ] && kill "$tunnel" 2>/dev/null || true
      remote e2e-down >/dev/null 2>&1 || true
    }
    trap teardown EXIT
    echo
    echo "==> e2e: building and serving ${full:0:7} on the host"
    git archive --format=tar HEAD | remote e2e-up "$full"
    ssh -o ConnectTimeout=20 -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -N \
      -L 13100:127.0.0.1:13100 -L 13101:127.0.0.1:13101 "$target" &
    tunnel=$!
    for _ in $(seq 1 30); do
      curl -fsS http://localhost:13100/api/v1/health >/dev/null 2>&1 && break
      sleep 1
    done
    curl -fsS http://localhost:13100/api/v1/health >/dev/null || { echo "e2e: tunnel to the app failed" >&2; exit 1; }
    echo "==> e2e: Playwright here against the host's build"
    # The specs read the same settings as the app (.env.example) and its database through the
    # tunnel. The Prisma client must match this commit's schema.
    pnpm exec prisma generate >/dev/null
    (
      set -a
      # shellcheck disable=SC1091
      . ./.env.example
      set +a
      export DATABASE_URL="postgresql://compass:compass@localhost:13101/compass"
      export E2E_BASE_URL="http://localhost:13100" CI=1
      if [ "$mode" = "full" ]; then
        pnpm exec playwright test --workers=2 --reporter=line
      else
        pnpm exec playwright test "${specs[@]}" --workers=2 --reporter=line
      fi
    )
    if [ "$mode" = "full" ]; then
      checks="$checks, e2e (browser here, app on the host)"
    else
      checks="$checks, ${#specs[@]} e2e spec(s) (browser here, app on the host)"
    fi
  fi
  echo
  echo "Verified ${full:0:7}: $checks all green."
  exit 0
fi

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
elif [ "$mode" = "changed" ]; then
  # Only the tests whose import graph reaches a changed file; the coverage floor needs the whole
  # suite, so it is checked by --full.
  step unit pnpm exec vitest run --changed "$base" --passWithNoTests
  step integration pnpm exec vitest run --config vitest.int.config.ts --changed "$base" --passWithNoTests
  if [ "${#specs[@]}" -gt 0 ]; then
    set -a
    # shellcheck disable=SC1091
    [ -f .env ] && . ./.env
    set +a
    # Playwright serves a production build (scripts/e2e-server.sh builds it when the source
    # changed); one retry, as CI had.
    step "e2e (${#specs[@]} specs)" pnpm exec playwright test "${specs[@]}" --retries=1
  fi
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
