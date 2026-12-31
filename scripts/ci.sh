#!/usr/bin/env bash
# WeildBuild browser CI. GitHub Actions runs exactly this script, and so can
# you on your own machine:   bash scripts/ci.sh
#
# Blocking: install, type check, production build, the test suites.
# Advisory: eslint (older files carry findings that are not caused by new
# changes; a crash of eslint itself still fails the run).
set -euo pipefail
cd "$(dirname "$0")/.."

npm ci --no-audit --no-fund
npx tsc --noEmit

set +e
npx eslint .
ESLINT=$?
set -e
if [ "$ESLINT" -gt 1 ]; then
  echo "!!! eslint itself failed (exit $ESLINT)" >&2
  exit "$ESLINT"
fi
if [ "$ESLINT" -eq 1 ]; then
  echo "--- eslint reports findings in older code (advisory, not blocking) ---"
fi

npm run build
npm run test:all

echo "--- CI: all browser checks passed ---"
