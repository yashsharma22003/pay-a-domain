#!/bin/sh
# Builds the contracts, deploys them to testnet and writes the contract IDs to
# deployments/testnet.json. Contracts already listed there are kept: delete the
# file to deploy everything again. Creates and funds a throwaway key if needed.
# Usage: scripts/deploy-testnet.sh
#
# The registry and the payee policy are deployed twice from the same Wasm:
#   demo  trusts the test root in crates/testchain, whose key is public
#   real  trusts the DNS root key, KSK-2024
# A company deploys its own account from the uploaded account Wasm.
set -eu
cd "$(dirname "$0")/.."
key=${STELLAR_KEY:-pay-a-domain}
stellar keys public-key "$key" >/dev/null 2>&1 ||
  stellar keys generate "$key" --network testnet --fund

stellar contract build --quiet
wasm=target/wasm32v1-none/release
# Bids up to 0.2 test XLM for a place in a busy ledger.
tx="--source-account $key --network testnet --inclusion-fee 2000000"
file=deployments/testnet.json
mkdir -p deployments
[ -f "$file" ] || echo '{ "network": "testnet" }' >"$file"

# Runs a command and stores what it prints, unless the entry already exists.
once() {
  entry=$1 && shift
  [ "$(jq "$entry" "$file")" = null ] || return 0
  value=$("$@")
  jq --arg value "$value" "$entry = \$value" "$file" >"$file.new"
  mv "$file.new" "$file"
}
id() { jq -r "$1" "$file"; }
upload() { stellar contract upload --wasm "$wasm/$1.wasm" $tx; }
deploy() {
  name=$1 && shift
  stellar contract deploy --wasm "$wasm/$name.wasm" $tx -- "$@"
}

once .registryWasmHash upload registry
once .registries.demo deploy registry \
  --anchors "$(cargo run --quiet -p testchain -- anchor)" --network '"Testnet"'
once .registries.real deploy registry \
  --anchors "$(cat scripts/root-anchor.json)" --network '"Testnet"'
once .probe deploy probe
# A policy's waiting period, in seconds, is fixed for good. A company picks one
# when it opens its account: a day, or a minute to try things out.
for policy in demo.60 real.60 real.86400; do
  name=${policy%.*} seconds=${policy#*.}
  once ".payeePolicies.$name[\"$seconds\"]" deploy payee_policy \
    --registry "$(id ".registries.$name")" --waiting_period "$seconds"
done
once .spendingLimit deploy spending_limit
once .accountWasmHash upload account
cat "$file"
