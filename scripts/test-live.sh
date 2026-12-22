#!/bin/sh
# Fetches a chain from live DNS and verifies it at the current time.
# Usage: scripts/test-live.sh [domain] [txt label]
set -eu
cd "$(dirname "$0")/.."
chain=$(mktemp)
trap 'rm -f "$chain"' EXIT
npm run --silent --prefix prover capture -- "${1:-cloudflare.com}" "${2:-_dmarc}" "$chain"
LIVE_CHAIN="$chain" cargo test --quiet -p dnssec -- --ignored --nocapture fresh_chain_verifies_now
