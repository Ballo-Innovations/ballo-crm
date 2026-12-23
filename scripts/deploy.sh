#!/usr/bin/env bash
# Deploy a commit straight from your checkout, with no GitHub Actions run:
#   pnpm deploy:env dev            # deploys origin/dev
#   pnpm deploy:env stage <ref>    # any branch, tag or SHA that is pushed
#   pnpm deploy:env prod <ref> --yes-prod
#
# It ships the commit's source to the host, builds the images there (`ballocrm <env> build`),
# uploads deploy/compose.yml and the scripts (`sync`), runs `deploy <sha>` (migrate, start,
# wait for healthy) and checks that `health` reports the new release.
#
# SSH: DEPLOY_SSH is the ssh destination (default: balloads_dev_staging, the root alias).
# With a root login the host command is `ballocrm`; for a team key (crm-<name>@host) set
# DEPLOY_CMD="" because the key's forced command already is ballocrm. Team keys cannot `sync`,
# so the script skips it for them and the host keeps its current compose.yml.
# Runbook: docs/07-dev-setup/environments-and-deployment.md ("How a deploy works").
set -euo pipefail

env="${1:-}"
ref="${2:-}"
confirm="${3:-}"
case "$env" in
  dev | stage) ;;
  prod) [ "$confirm" = "--yes-prod" ] || { echo "prod needs: deploy.sh prod <ref> --yes-prod" >&2; exit 1; } ;;
  *) echo "usage: scripts/deploy.sh dev|stage|prod [ref] [--yes-prod]" >&2; exit 1 ;;
esac

target="${DEPLOY_SSH:-balloads_dev_staging}"
cmd="${DEPLOY_CMD-ballocrm}"
remote() { ssh -o ConnectTimeout=20 -o ServerAliveInterval=30 -o ServerAliveCountMax=20 "$target" "${cmd:+$cmd }$env $*"; }

git fetch --quiet origin
[ -n "$ref" ] || ref="origin/$env"
[ "$env" != "prod" ] || [ "$ref" != "origin/prod" ] || ref="origin/main"
sha="$(git rev-parse --verify "$ref^{commit}")"
git branch -r --contains "$sha" | grep -q . || {
  echo "$sha is not on any pushed branch: push it first so the release can be traced" >&2
  exit 1
}

echo "Deploying $(git log --oneline -1 "$sha") to $env via $target"

echo "1/4 build images on the host"
git archive --format=tar "$sha" | remote build "$sha"

echo "2/4 sync deploy files"
if [ -n "$cmd" ]; then
  git archive --format=tar "$sha:deploy" compose.yml deploy.sh backup.sh | remote sync
else
  echo "    skipped: team keys cannot sync; the host keeps its compose.yml"
fi

echo "3/4 deploy"
remote deploy "$sha"

echo "4/4 health"
for _ in $(seq 1 12); do
  if remote health 2>/dev/null | grep -q "\"release\":\"$sha\""; then
    echo "Live on $env: $sha"
    exit 0
  fi
  sleep 5
done
echo "health did not report release $sha" >&2
exit 1
