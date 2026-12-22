# Pay a Domain

Pay a domain, not an address. A Stellar contract finds the address a domain published in its own DNS, checks the domain's DNSSEC signatures on-chain, and a company's smart account refuses to pay anything else.

**Status: milestone 1 of 7.** The DNSSEC verifier and the chain fetcher work locally. There are no contracts and no app yet, so nothing runs on Stellar. Built for Stellar Hacks: Full Orbit (December 2026). Unaudited.

The design is in [docs/spec.md](docs/spec.md).

## What is here

- `crates/dnssec`: `no_std` Rust library that checks a DNSSEC chain from the root key to a domain's payment record. It has no dependencies; the caller supplies SHA-256 and P-256.
- `prover`: TypeScript tool that fetches a chain over DNS-over-HTTPS and writes it as JSON in signing order. It does not check signatures; the library does.

## Try it

Needs Rust 1.88 or later and Node 22.18 or later.

```sh
cargo test                          # includes a real .com chain recorded on 2026-12-22
npm ci --prefix prover
npm test --prefix prover
scripts/test-live.sh cloudflare.com # fetches a chain now and verifies it now
```

No public domain has a `_stellar-pay` record yet, so the recorded and live tests end at the domain's `_dmarc` TXT record instead. The setting that allows this is compiled only into tests.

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
