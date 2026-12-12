#!/usr/bin/env bash
# Launch Playwright Inspector + browser on BEKO Atlantis (hash routes).
set -euo pipefail
cd "$(dirname "$0")"

# Only load URL/session vars — full `.env` has Playwright selectors (parens) invalid for bash `source`
if [[ -f .env ]]; then
  # shellcheck disable=SC1090
  eval "$(node load-env-shell.mjs)"
fi

BASE="${BASE_URL:-http://192.168.1.97:3050}"
LOGIN="${LOGIN_PATH:-/#/access/signin}"
START="${BASE}${LOGIN}"
STATE="${STORAGE_STATE:-../output/playwright-auth.json}"

mkdir -p ../output

if [[ "$LOGIN" == "/" || "$LOGIN" == "" ]]; then
  echo "WARN: LOGIN_PATH looks wrong ($LOGIN). In .env use: LOGIN_PATH=\"/#/access/signin\"" >&2
fi

ARGS=(codegen "$START")
if [[ "${1:-}" == "--save-auth" ]]; then
  echo "Log in in the browser, then close the Playwright Codegen window to save session to $STATE"
  ARGS=(codegen --save-storage="$STATE" "$START")
elif [[ -f "$STATE" ]]; then
  echo "Loading session: $STATE"
  ARGS=(codegen --load-storage="$STATE" "$START")
fi

echo "Starting: npx playwright ${ARGS[*]}"
exec npx playwright "${ARGS[@]}"
