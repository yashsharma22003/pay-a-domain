# Pay a Domain

Pay a domain, not an address. A Stellar contract finds the address a domain published in its own DNS, checks the domain's DNSSEC signatures on-chain, and a company's smart account refuses to pay anything else.

**Status: milestone 5 of 7.** On Stellar testnet, a company's account pays the address a test domain has proven and refuses everything else, from the command line or from the web app. No real domain has published a payment record yet. Built for Stellar Hacks: Full Orbit (December 2026). Unaudited.

The design is in [docs/spec.md](docs/spec.md).

## What is here

- `crates/dnssec`: `no_std` Rust library that checks a DNSSEC chain from the root key to a domain's payment record. It has no dependencies; the caller supplies SHA-256 and P-256.
- `contracts/registry`: the contract that checks a proof and stores the domain's address. It has no admin and no upgrade function.
- `contracts/payee-policy`: a policy for OpenZeppelin smart accounts. It allows a token transfer only to the proven address of a domain the company approved, after a waiting period.
- `contracts/account`: the company's account, an OpenZeppelin smart account. It has no rule, and admins cannot add one, that lets tokens leave without the payee policy.
- `contracts/spending-limit`: OpenZeppelin's spending limit policy as a contract of its own.
- `contracts/probe`: a small contract that runs the same verifier on real domains. It stores nothing.
- `contracts/common`: connects the library to Stellar's built-in SHA-256 and P-256.
- `crates/testchain`: signs complete chains with test keys.
- `prover`: TypeScript tool that fetches a chain over DNS-over-HTTPS and writes it as JSON in signing order. It does not check signatures; the library does.
- `web`: the app. Pay a test domain, then try the wallet-change scam. Keys are created in the browser and hold only test money.
- `client`: TypeScript code that the app and the demo share: opening an account, submitting proofs, paying.
- `demo`: runs a company's payments on testnet, allowed and refused. Also renews a domain's proof, which `.github/workflows/renew.yml` does every day.
- `integration-tests`: the same contracts together, as built for release.

## On testnet

| Contract | ID |
|---|---|
| Registry, demo (trusts the test root) | [`CBGBPQUD...KZL`](https://stellar.expert/explorer/testnet/contract/CBGBPQUD6XSXTFZGIEF4EFIEHX5RFSJLE5JTANK4FLO765W4ZCUIRKZL) |
| Registry, real (trusts the DNS root key) | [`CBZPZLVJ...KZJ`](https://stellar.expert/explorer/testnet/contract/CBZPZLVJG2MCGXTZHMON3G2BH5MWJOIT4O6W4ZZCPJMQC2ANPSMXRKZJ) |
| Payee policy, on the demo registry | [`CDJCRO5T...JQ6`](https://stellar.expert/explorer/testnet/contract/CDJCRO5TWRMJWSC5IHRL7VR2UMXJ7OUATEIDQBF75O3UYY3QSSBCUJQ6) |
| Payee policy, on the real registry | [`CAZ3NEYX...XYV`](https://stellar.expert/explorer/testnet/contract/CAZ3NEYXNQXZ4WIECKFREUEFOK3ZHG7EMZGTIEH4BGR5UOQIV4IBUXYV) |
| Spending limit | [`CBJFH2T4...LRZ`](https://stellar.expert/explorer/testnet/contract/CBJFH2T4ZDM2AQIAAKKTDNWVM6OTELAS57E4PNPUZJGUWDJHV7WBQLRZ) |
| Probe | [`CDTFCLRH...4VV`](https://stellar.expert/explorer/testnet/contract/CDTFCLRHKWU3PILV3ATDNWRI3JFN4M5PYTVYM5IXAHQGIC3YV566F4VV) |

Both registries run the same Wasm. Only the root key given at deployment differs, and it cannot be changed later. The payee policies here wait 60 seconds before a new address can be paid, so that a demo can show it. A company would use a day or more.

### A supplier changes wallets

One run of `make demo`, with test domains, in order:

| Step | Result | Transaction |
|---|---|---|
| The admin approves acme-7f9c.test | Approved | [`028c8b81`](https://stellar.expert/explorer/testnet/tx/028c8b81ce36c52cb15f523e6cfa0bd70962ea90cb69d9d59105f99c30c9ccff) |
| The supplier's address is proven | Proven | [`2765dd7d`](https://stellar.expert/explorer/testnet/tx/2765dd7d165957d7a71567c25b26a7761f7041f34fc8a1130197ae1b128c05b0) |
| Anyone may tell the account about it | Linked | [`4858cf80`](https://stellar.expert/explorer/testnet/tx/4858cf80f72e8514ec222edd3c93fd378dc17b85e4f5207b05d642ac2ff2c5a7) |
| The clerk pays the supplier | Paid 100 TESTUSD | [`95a4a4f6`](https://stellar.expert/explorer/testnet/tx/95a4a4f64fda654a679932df28179b6ed788081972f1a0379c5e8e82d3d48a12) |
| "We have a new wallet", says an email | Refused: UnknownRecipient | [`119099f0`](https://stellar.expert/explorer/testnet/tx/119099f068875b00c12c58c1e53a3fd21231ed1f4460c7b698a69952fb212f8f) |
| The thief proves an address for acrne-7f9c.test | Proven | [`c06206b5`](https://stellar.expert/explorer/testnet/tx/c06206b52280487845d7b03413ab1a7005b9b86c1ebb0883b97386b652eb8373) |
| It is a real proof, for a domain nobody approved | Refused: UnknownRecipient | [`76e5f901`](https://stellar.expert/explorer/testnet/tx/76e5f9015f1eba9bfffcfff32fa9056eb768ed32c1e5d881b24d76eef06542d6) |
| The supplier really changes wallets | Proven | [`a9ffb450`](https://stellar.expert/explorer/testnet/tx/a9ffb45086c3ac7499f83d7f5ab5057ec80dd78c19edfcf569e5a1dbb90ed978) |
| The old address stops at once | Refused: AddressChanged | [`c383239f`](https://stellar.expert/explorer/testnet/tx/c383239fe50a8006e92a99dccf88dd88832257a3dc4f8cbc4b09a6bcd531eeaf) |
| Anyone may tell the account about the new one | Linked | [`aa03821a`](https://stellar.expert/explorer/testnet/tx/aa03821a3354baf772745790d168140144b80776ca8536469174d500888e490e) |
| The new address has to wait | Refused: TooEarly | [`c7d1fec2`](https://stellar.expert/explorer/testnet/tx/c7d1fec2121e2e82787a6fdb3220612db2817039df7b3fef0f95b2076c846937) |
| The clerk pays the new address | Paid 100 TESTUSD | [`8a3971d0`](https://stellar.expert/explorer/testnet/tx/8a3971d0dcf4cb383190ce5160074adf58f1d3c02ea2c3658f5d824879e851a3) |
| The supplier stops all payments | Proven | [`f4765fd2`](https://stellar.expert/explorer/testnet/tx/f4765fd20ab8ae303b67a08d58add240de4b1165c90362d72c9da697a0c79dcb) |
| Nothing can be paid until a new address is proven | Refused: NoCurrentAddress | [`51675043`](https://stellar.expert/explorer/testnet/tx/5167504339c3c49c683494b5ec3d036dc493edff2a3ad33bd4957a9cc2e99753) |

The refused payments are real transactions too. The clerk signed each one, and the account's check stopped it.

### Proofs

| What happened | Transaction |
|---|---|
| Test domain `acme.test` proven | [`f9f86c80`](https://stellar.expert/explorer/testnet/tx/f9f86c80d80ad7d27b9d808152f6500c36d058f82765ef3aa4b5e5f5ea57b3e6) |
| Its address changed by a newer record | [`4859f793`](https://stellar.expert/explorer/testnet/tx/4859f7933cac23fe19147d69fef5eb41954274057d644cecbbd79ece0df5bb11) |
| Live `cloudflare.com` keys checked from the DNS root | [`7d2db90b`](https://stellar.expert/explorer/testnet/tx/7d2db90b08c2bb878357b1e97dc832616f9adc9dae8289ac759a44a95f6d2d81) |
| Live `nic.online` keys checked from the DNS root | [`3855dffc`](https://stellar.expert/explorer/testnet/tx/3855dffc2eec32b670e93a5b799ac8218733a3ac2bfcbafca6c244518cff403c) |

**What this does not show yet:** no real domain has published a payment record, so the real registry is still empty. `acme.test` is signed with test keys that are in this repository. Anyone can sign for the demo registry, so it proves nothing about real domains.

## Try it

Needs Rust 1.91 or later, Node 22.18 or later and `make`. Building and testing the contracts also needs the `wasm32v1-none` target, Stellar CLI 30 and `jq`.

```sh
make web                            # the app, at http://localhost:5173
make demo                           # payments on testnet, about four minutes, no wallet needed
make test                           # includes a real .com chain recorded on 2026-12-22
make fuzz                           # a longer random-input run, about a minute
make budget                         # measures one proof in the built contract
scripts/test-live.sh cloudflare.com # fetches a chain now and verifies it now
```

No public domain has a `_stellar-pay` record yet, so the recorded and live tests end at the domain's `_dmarc` TXT record instead. The setting that allows this is compiled only into tests.

In the app, the button "Open a test company" creates everything it needs. You can also let a [Varial](https://chromewebstore.google.com/detail/bcacfldlkkdogcmkkibnjlakofdplcbk) wallet (formerly Freighter) play the clerk: it signs one normal transaction per payment. Type any real domain to see whether it signs its DNS and has published an address. To pay a domain of your own, choose the real domain option on the first screen and add the DNS record it shows.

To deploy your own copy to testnet and prove a test domain:

```sh
rm deployments/testnet.json         # contracts listed there are kept
scripts/deploy-testnet.sh
cargo run -p testchain -- sign acme.test G... > chain.json # any G... address
scripts/submit-chain.sh demo chain.json
```

To fetch the chain of a domain that does have the record:

```sh
npm start -w prover -- example.com
```

## How it is tested

- Each rule in section 5 of the spec has tests that break it and check the reason for refusal.
- Payments run through the release builds of the policy and the account. Tests check the exact reason for each refusal, and try to get around the policy: other rules, missing signatures, other token calls, removing the policy.
- Real chains for 51 signed domains, recorded from DNS, are checked by this library and by a second verifier built on [hickory-proto](https://crates.io/crates/hickory-proto). Both accept the same 34. The other 17 are signed with an RSA key too small for this library, and it refuses all of them.
- Random damage: the parser must account for every byte it accepts, no change survives without the keys, and any damaged chain that is still accepted must mean the same thing to the second verifier.

## Limits

- A hacked DNS account at the supplier is delayed by the waiting period, not stopped. The same goes for stolen admin keys at the company, which can approve a domain of the thief's own.
- The registry cannot see DNS. After a supplier changes its record, someone has to submit the new one. Until then, the old address can still be paid while its old signature is valid.
- The DNS root and the operators of top-level domains are trusted.
- Only domains directly below a top-level domain (`acme.com`, not `acme.co.uk`).
- Only P-256 (algorithm 13) and RSA-2048 with exponent 65537 (algorithm 8). Domains whose top-level domain signs with a smaller RSA key are refused. On 23 December 2026 that included `.org`, `.io`, `.de` and `.xyz`; `.com`, `.net`, `.in` and `.online` work.

## Credits

Test data comes from the RFCs, IANA and the ENS test suite. See [crates/dnssec/fixtures/README.md](crates/dnssec/fixtures/README.md).
