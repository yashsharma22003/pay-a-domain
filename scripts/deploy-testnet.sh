#!/bin/sh
# Builds the contracts, deploys them to testnet and writes the contract IDs to
# deployments/testnet.json. Creates and funds a throwaway key if needed.
# Usage: scripts/deploy-testnet.sh
#
# The registry is deployed twice from one uploaded Wasm:
#   demo  trusts the test root in crates/testchain, whose key is public
#   real  trusts the DNS root key, KSK-2024
set -eu
cd "$(dirname "$0")/.."
key=${STELLAR_KEY:-pay-a-domain}
stellar keys public-key "$key" >/dev/null 2>&1 ||
  stellar keys generate "$key" --network testnet --fund

stellar contract build --quiet
wasm=target/wasm32v1-none/release
tx="--source-account $key --network testnet"
registry_hash=$(stellar contract upload --wasm "$wasm/registry.wasm" $tx)

deploy_registry() {
  stellar contract deploy --wasm-hash "$registry_hash" $tx -- \
    --anchors "$1" --network '"Testnet"'
}
demo=$(deploy_registry "$(cargo run --quiet -p testchain -- anchor)")
real=$(deploy_registry "$(cat scripts/root-anchor.json)")
probe=$(stellar contract deploy --wasm "$wasm/probe.wasm" $tx)

mkdir -p deployments
jq -n --arg demo "$demo" --arg real "$real" --arg probe "$probe" --arg hash "$registry_hash" '{
  network: "testnet",
  registryWasmHash: $hash,
  registries: { demo: $demo, real: $real },
  probe: $probe
}' | tee deployments/testnet.json
