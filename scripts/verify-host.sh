#!/usr/bin/env bash
# Runs the full gate (lint, typecheck, unit + coverage, migrations, integration, build, e2e) on
# the dev/stage host, detached from this machine: `ballocrm dev verify-bg` starts it and short
# `verify-status` calls follow it, so a laptop that stalls or drops SSH cannot kill the run.
#   pnpm verify:host          # checks HEAD (commit first)
#   pnpm verify:host <ref>    # any commit
# SSH as scripts/deploy.sh: DEPLOY_SSH (default the root alias), DEPLOY_CMD="" for a team key.
set -euo pipefail
target="${DEPLOY_SSH:-balloads_dev_staging}"
cmd="${DEPLOY_CMD-ballocrm}"
ref="${1:-HEAD}"
sha="$(git rev-parse --verify "$ref^{commit}")"
remote() { ssh -o ConnectTimeout=30 -o ServerAliveInterval=15 "$target" "${cmd:+$cmd }dev $*"; }

if [ "$ref" = "HEAD" ] && { ! git diff --quiet HEAD || [ -n "$(git ls-files --others --exclude-standard)" ]; }; then
  echo "warning: uncommitted changes are not sent; the host checks ${sha:0:7} only."
fi
echo "Checking $(git log --oneline -1 "$sha") on $target (full gate, e2e included)"
for attempt in 1 2 3; do
  git archive --format=tar "$sha" | remote verify-bg "$sha" && break
  [ "$attempt" = 3 ] && { echo "could not start the run" >&2; exit 1; }
  sleep 10
done

last=""
while :; do
  sleep 60
  set +e
  out="$(remote verify-status "$sha" 2>&1)"
  code=$?
  set -e
  case "$code" in
    0 | 1)
      echo "$out"
      [ "$code" = 0 ] && echo "Verified ${sha:0:7} on the host: full gate green."
      exit "$code"
      ;;
    3)
      step="$(echo "$out" | grep '^==>' | tail -1 || true)"
      if [ -n "$step" ] && [ "$step" != "$last" ]; then echo "$step"; last="$step"; fi
      ;;
    *) echo "(status unavailable, retrying)" ;;
  esac
done
