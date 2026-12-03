#!/usr/bin/env bash
# Serves the production build for the e2e suite (playwright.config.ts starts it).
# A production build answers in milliseconds, where the dev server compiles each page on its
# first visit and makes specs time out on a busy machine. It builds only when the source has
# changed since the last build; E2E_REBUILD=1 forces a build. Under CI=1 (pnpm verify, which
# has just built) it serves the existing build as it is.
set -euo pipefail
cd "$(dirname "$0")/.."

stamp=.next/e2e-build-stamp
paths=(src prisma public next.config.ts package.json pnpm-lock.yaml)
# The stamp needs git. Under CI it is never compared, and the host's verify runs on a source
# archive with no .git, so it is only worked out where it is used.
current=""
if [[ -z "${CI:-}" ]]; then
  current=$(git rev-parse HEAD)-$({ git diff HEAD -- "${paths[@]}"; git ls-files -o --exclude-standard -- "${paths[@]}" | xargs cat 2>/dev/null; } | shasum | cut -c1-12)
fi
if [[ "${E2E_REBUILD:-}" == 1 || ! -f .next/standalone/server.js ]] ||
  [[ -z "${CI:-}" && "$(cat "$stamp" 2>/dev/null)" != "$current" ]]; then
  pnpm build
  if [[ -n "$current" ]]; then echo "$current" > "$stamp"; fi
fi
# The standalone server only serves these when they sit beside it.
rm -rf .next/standalone/.next/static .next/standalone/public
cp -R .next/static .next/standalone/.next/static
if [[ -d public ]]; then cp -R public .next/standalone/public; fi
exec node .next/standalone/server.js
