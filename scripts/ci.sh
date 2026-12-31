#!/usr/bin/env bash
# WeildBuild browser CI: everything GitHub Actions runs, in order. Stops at the first failure.
# The end-to-end checks need the server (API_URL) and the client (WEB_URL) running; start them with
# scripts/e2e.sh when you want to run those locally.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== typecheck"; npm run typecheck
echo "== unit tests (engine: world, physics, cameras, session, scripting, terrain, editing)"; npm test
echo "== production build (static export)"; npm run build
echo "all checks passed"
