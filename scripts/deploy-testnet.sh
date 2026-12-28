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
# Seconds before a new address can be paid. The demo policy waits only a minute,
# so that the tests can wait it out.
waiting_period=${WAITING_PERIOD:-86400}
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
once .waitingPeriods.demo echo 60
once .waitingPeriods.real echo "$waiting_period"
for name in demo real; do
  once ".payeePolicies.$name" deploy payee_policy \
    --registry "$(id ".registries.$name")" --waiting_period "$(id ".waitingPeriods.$name")"
done
once .spendingLimit deploy spending_limit
once .accountWasmHash upload account
cat "$file"
