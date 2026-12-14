#!/usr/bin/env bash
# Build the indexable production site into site-snapshot/production-site from the
# committed preview in public/. Does not touch public/ and does not deploy.
# Run from site-snapshot/.
set -euo pipefail
rm -rf production-site
cp -r public production-site
TRIANGUL8_PRODUCTION=1 TRIANGUL8_ALLOW_INDEX=1 TRIANGUL8_PUBLIC_DIR=production-site node scripts/apply-head-contract.mjs
# Build notes that should not be served publicly.
rm -f production-site/snapshot-manifest.json production-site/vercel.json
