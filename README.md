# Pay a Domain

Pay a domain, not an address. A Stellar contract finds the address a domain published in its own DNS, checks the domain's DNSSEC signatures on-chain, and a company's smart account refuses to pay anything else.

**Status: milestone 2 of 7.** The registry contract checks a full proof on Stellar testnet and stores the address. The smart account policy and the app are not built yet, so nothing blocks a payment so far. Built for Stellar Hacks: Full Orbit (December 2026). Unaudited.

The design is in [docs/spec.md](docs/spec.md).

## What is here

- `crates/dnssec`: `no_std` Rust library that checks a DNSSEC chain from the root key to a domain's payment record. It has no dependencies; the caller supplies SHA-256 and P-256.
- `contracts/registry`: the contract that checks a proof and stores the domain's address. It has no admin and no upgrade function.
- `contracts/probe`: a small contract that runs the same verifier on real domains. It stores nothing.
- `contracts/common`: connects the library to Stellar's built-in SHA-256 and P-256.
- `crates/testchain`: signs complete chains with test keys.
- `prover`: TypeScript tool that fetches a chain over DNS-over-HTTPS and writes it as JSON in signing order. It does not check signatures; the library does.

## On testnet

| Contract | ID |
|---|---|
| Registry, demo (trusts the test root) | [`CBGBPQUD...KZL`](https://stellar.expert/explorer/testnet/contract/CBGBPQUD6XSXTFZGIEF4EFIEHX5RFSJLE5JTANK4FLO765W4ZCUIRKZL) |
| Registry, real (trusts the DNS root key) | [`CBZPZLVJ...KZJ`](https://stellar.expert/explorer/testnet/contract/CBZPZLVJG2MCGXTZHMON3G2BH5MWJOIT4O6W4ZZCPJMQC2ANPSMXRKZJ) |
| Probe | [`CDTFCLRH...4VV`](https://stellar.expert/explorer/testnet/contract/CDTFCLRHKWU3PILV3ATDNWRI3JFN4M5PYTVYM5IXAHQGIC3YV566F4VV) |

Both registries run the same Wasm. Only the root key given at deployment differs, and it cannot be changed later.

| What happened | Transaction |
|---|---|
| Test domain `acme.test` proven | [`f9f86c80`](https://stellar.expert/explorer/testnet/tx/f9f86c80d80ad7d27b9d808152f6500c36d058f82765ef3aa4b5e5f5ea57b3e6) |
| Its address changed by a newer record | [`4859f793`](https://stellar.expert/explorer/testnet/tx/4859f7933cac23fe19147d69fef5eb41954274057d644cecbbd79ece0df5bb11) |
| Live `cloudflare.com` keys checked from the DNS root | [`7d2db90b`](https://stellar.expert/explorer/testnet/tx/7d2db90b08c2bb878357b1e97dc832616f9adc9dae8289ac759a44a95f6d2d81) |
| Live `nic.online` keys checked from the DNS root | [`3855dffc`](https://stellar.expert/explorer/testnet/tx/3855dffc2eec32b670e93a5b799ac8218733a3ac2bfcbafca6c244518cff403c) |

**What this does not show yet:** no real domain has published a payment record, so the real registry is still empty. `acme.test` is signed with test keys that are in this repository. Anyone can sign for the demo registry, so it proves nothing about real domains.

## Try it

Needs [rustup](https://rustup.rs), Node 22.18 or later, Stellar CLI 30.1.0, `jq` and `make`. `rust-toolchain.toml` selects Rust 1.97.0 and the `wasm32v1-none` target.

```sh
make test                           # includes a real .com chain recorded on 2026-12-22
make budget                         # measures one proof in the built contract
scripts/test-live.sh cloudflare.com # fetches a chain now and verifies it now
```

No public domain has a `_stellar-pay` record yet, so the recorded and live tests end at the domain's `_dmarc` TXT record instead. The setting that allows this is compiled only into tests.

To check that the contracts on testnet were built from this source:

```sh
stellar contract build --locked
sha256sum target/wasm32v1-none/release/registry.wasm
jq -r .registryWasmHash deployments/testnet.json   # the hash above should match
stellar contract fetch --network testnet --out-file target/deployed.wasm \
  --id "$(jq -r .registries.real deployments/testnet.json)"
sha256sum target/deployed.wasm                     # and so should this one
```

The hashes match only with Rust 1.97.0 and Stellar CLI 30.1.0, because both write their version into the Wasm.

To deploy your own copy to testnet and prove a test domain:

```sh
scripts/deploy-testnet.sh
cargo run -p testchain -- sign acme.test G... > chain.json # any G... address
scripts/submit-chain.sh demo chain.json
```

To fetch the chain of a domain that does have the record:

```sh
npm run build --prefix prover
node prover/dist/cli.js example.com
```

## Limits

- Only domains directly below a top-level domain (`acme.com`, not `acme.co.uk`).
- Only P-256 (algorithm 13) and RSA-2048 with exponent 65537 (algorithm 8). Many RSA-signed domains use a smaller zone key and are refused.

## Credits

Test data comes from the RFCs, IANA and the ENS test suite. See [crates/dnssec/fixtures/README.md](crates/dnssec/fixtures/README.md).
