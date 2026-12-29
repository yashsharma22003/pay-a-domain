#!/bin/sh
# Asks testnet for the Wasm hash of each contract in deployments/testnet.json
# and compares it with the local build. Fails if one differs.
# Usage: scripts/compare-testnet.sh, after `make build`
set -eu
cd "$(dirname "$0")/.."
ids=deployments/testnet.json
failed=0

compare() {
  built=$(sha256sum "target/wasm32v1-none/release/$2.wasm" | cut -d' ' -f1)
  if [ "$3" = "$built" ]; then
    echo "$1: same as on testnet"
  else
    echo "$1: differs. Testnet has $3, this build is $built"
    failed=1
  fi
}
deployed() {
  stellar contract info hash --quiet --network testnet --id "$(jq -r "$1" "$ids")"
}

for root in demo real; do
  compare "registry, $root" registry "$(deployed ".registries.$root")"
  for seconds in $(jq -r ".payeePolicies.$root | keys[]" "$ids"); do
    compare "payee policy, $root, $seconds s" payee_policy \
      "$(deployed ".payeePolicies.$root[\"$seconds\"]")"
  done
done
compare "spending limit" spending_limit "$(deployed .spendingLimit)"
compare "probe" probe "$(deployed .probe)"
# Each company deploys its own account from this uploaded Wasm.
compare "account" account "$(jq -r .accountWasmHash "$ids")"
exit $failed
