#!/bin/sh
# Sends a chain, as written by the prover or by testchain, to a contract.
# Usage: scripts/submit-chain.sh demo|real|probe <chain.json>
set -eu
target=$1
file=$2
ids=$(dirname "$0")/../deployments/testnet.json
case $target in
  demo | real) id=$(jq -r ".registries.$target" "$ids") method=prove steps=6 ;;
  probe) id=$(jq -r .probe "$ids") method=check steps=5 ;; # stops at the domain's keys
  *) echo "Usage: $0 demo|real|probe <chain.json>" >&2 && exit 1 ;;
esac
chain=$(jq -c "[.sets[:$steps][] | {data, signature}]" "$file")
# --send=yes: checking a chain on the probe changes nothing, and would
# otherwise only be simulated.
stellar contract invoke --id "$id" --source-account "${STELLAR_KEY:-pay-a-domain}" \
  --network testnet --inclusion-fee 2000000 --send=yes -- "$method" --chain "$chain"
