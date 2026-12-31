#!/usr/bin/env bash
# Run every browser end-to-end suite against a running server (:8000) and client (:3000).
# Usage: bash scripts/e2e.sh   (screenshots land in test-results/)
set -euo pipefail
cd "$(dirname "$0")/.."
curl -sf http://localhost:8000/health > /dev/null || { echo "Start the server first: cd ../weildbuild-server && node scripts/local.mjs"; exit 1; }
curl -sf http://localhost:3000 > /dev/null || { echo "Start the client first: NEXT_PUBLIC_API_URL=http://localhost:8000 npm run dev"; exit 1; }
node scripts/e2e.mjs
node scripts/e2e-studio.mjs
node scripts/e2e-game.mjs
node scripts/e2e-publish.mjs
echo "all end-to-end suites passed"
