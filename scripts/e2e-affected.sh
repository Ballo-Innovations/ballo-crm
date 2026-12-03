#!/usr/bin/env bash
# Prints the Playwright specs a change needs, one per line, for `pnpm verify` (scripts/verify.sh).
#   bash scripts/e2e-affected.sh [base [head]]   # base: the merge base with origin/dev by default;
#                                                # head: a commit, instead of the working tree
# The change is everything since the base, committed or not. A spec is picked when:
#   - the spec itself changed;
#   - a screen it visits changed (src/app/<route> or src/app/(app)/<route>, matched against the
#     routes the spec opens with page.goto);
#   - a module behind such a screen changed (src/modules/<name>, through route_of below);
#   - shared code changed (components, lib, the root layout, styles, schema, dependencies, the
#     e2e helpers or config): then the broad SWEEP below runs, which walks every main screen.
# Docs, unit and integration tests pick nothing. The whole suite runs with `pnpm verify --full`.
set -euo pipefail
cd "$(dirname "$0")/.."

base="${1:-$(git merge-base HEAD origin/dev 2>/dev/null || git rev-parse HEAD)}"
SWEEP="e2e/smoke.spec.ts e2e/smoke-flow.spec.ts e2e/layout.spec.ts e2e/mobile-390.spec.ts e2e/auth.spec.ts"

# Module -> the routes that show it, where the names differ.
route_of() {
  case "$1" in
    dashboards) echo "dashboard forecast" ;;
    leadgen) echo "leads" ;;
    abm) echo "accounts" ;;
    cims) echo "accounts" ;;
    organisations) echo "settings signup invite" ;;
    onboarding) echo "onboarding signup" ;;
    password-reset) echo "forgot-password reset-password" ;;
    search | assistant) echo "dashboard" ;;
    csv) echo "accounts leads" ;;
    *) echo "$1" ;;
  esac
}

# Specs that open /<route> or are named after it.
specs_for_route() {
  local r="$1"
  grep -lE "goto\([\"'\`]/$r([/?\"'\`]|$)" e2e/*.spec.ts 2>/dev/null || true
  ls e2e/"$r"*.spec.ts 2>/dev/null || true
}

if [ -n "${2:-}" ]; then
  changed="$(git diff --name-only "$base" "$2")"
else
  changed="$({
    git diff --name-only "$base" -- .
    git ls-files --others --exclude-standard
  } | sort -u)"
fi

picked=""
add() { picked="$picked"$'\n'"$*"; }

while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in
    e2e/*.spec.ts) [ -f "$f" ] && add "$f" ;;
    *.md | docs/* | *.test.ts | CHANGELOG* | .husky/* | deploy/* | .claude/* | .github/*) ;;
    scripts/e2e-server.sh) add $SWEEP ;;
    scripts/*) ;;
    src/app/\(app\)/*)
      r="${f#src/app/(app)/}"
      r="${r%%/*}"
      r="${r#(}" r="${r%)}"
      case "$r" in layout.tsx | loading.tsx | error.tsx) add $SWEEP ;; *) add "$(specs_for_route "$r")" ;; esac
      ;;
    src/app/api/*) add "$(grep -lE "request\.|/api/" e2e/*.spec.ts 2>/dev/null | head -5)" ;;
    src/app/*/*)
      r="${f#src/app/}"
      add "$(specs_for_route "${r%%/*}")"
      ;;
    src/modules/*)
      m="${f#src/modules/}"
      m="${m%%/*}"
      for r in $(route_of "$m"); do add "$(specs_for_route "$r")"; done
      ;;
    *) add $SWEEP ;;
  esac
done <<<"$changed"

printf '%s\n' $picked | grep -E '^e2e/.+\.spec\.ts$' | sort -u || true
