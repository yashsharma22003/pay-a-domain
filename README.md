# Pay a Domain

**Pay `acme.com`, not `GB7X...`.** A company account on Stellar that pays a supplier only at the address the supplier's own domain has published. A contract checks the domain's DNSSEC signatures itself, starting from the DNS root key. If an email says "we changed our wallet", the account refuses to pay.

![The account refuses to pay an address that came from an email](docs/images/refused.png)

Built for Stellar Hacks: Full Orbit (December 2026). It runs on Stellar testnet and is unaudited. **No real domain has published a payment record yet**, so the payments below use test domains. [What is real and what is not](#what-is-real-and-what-is-not) has the details.

## Who it is for

Finance teams that pay suppliers in stablecoins, and the suppliers who want to be paid at the right address.

Business email compromise cost its victims [over $3 billion in 2025](https://therecord.media/cyber-fraud-surges-to-17-billion-fbi-ic3), according to the FBI. That counts all payments, not only crypto. One common version is a single email with new payment details. A token transfer is hard to take back, so the check has to come first.

| Someone writes "please use our new wallet" | List of approved addresses | Pay a Domain |
|---|---|---|
| It is a scam | The employee is fooled and updates the list | Refused. The domain still publishes the old address |
| It is true | The employee has to find out and update the list | The domain publishes the new address, and it can be paid after a waiting period |

**Why not a Stellar federation address?** Names like `billing*acme.com` are looked up on a web server, and the payer has to trust the answer. A contract cannot make that check. DNSSEC records carry signatures, so here the paying account can refuse on its own, whatever the app or the employee says.

## How to run

You need Node 22.18 or later and `make`. There are no environment variables to set and no wallet to bring. This one command runs the whole story on testnet, about four and a half minutes with two payments made and five refused:

```sh
make demo
```

It prints a link for every transaction. For the app you also need Rust, installed with [rustup](https://rustup.rs), which picks the right version by itself:

```sh
make web        # http://localhost:5173
```

Press "Open a test company", approve the supplier and pay it. Then try what the email on the right asks for.

To check the code, you also need [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30:

```sh
make test                           # includes a real .com chain recorded on 2026-12-22
make fuzz                           # a longer random-input run
make budget                         # measures one proof in the built contract
make compare                        # the build is the same Wasm that runs on testnet
scripts/test-live.sh cloudflare.com # fetches a chain now and verifies it now
```

## How it works

1. The supplier adds one DNS record: `_stellar-pay.acme.com TXT "v=sp1; net=testnet; addr=G..."`. Its DNS provider signs it. The address can be an account (`G...`) or a smart wallet (`C...`).
2. The company's admins approve `acme.com` once.
3. Anyone submits the six signed record sets that lead from the DNS root through `.com` to that record. The **registry** contract checks every signature and stores the address for at most seven days.
4. A clerk sends an ordinary token transfer from the company's smart account.
5. The account asks the **payee policy**. It allows the transfer only if the recipient is the current address of an approved domain and the waiting period is over.

Nobody runs an oracle or a directory. The registry has no admin and no upgrade function. The account has no rule, and admins cannot add one, that lets tokens leave without the payee policy.

A supplier whose wallet is stolen publishes `addr=none`, and payments stop once that record is proven.

The full design, with every rule and attack, is in [docs/spec.md](docs/spec.md).

## What is real and what is not

| Part | Status |
|---|---|
| Contracts, transactions and refusals | Real, on testnet. The refused payments were signed, sent and stopped by the account |
| DNSSEC checks from the real root key | Real. The live keys of `cloudflare.com` and `nic.online` were checked on testnet |
| Payment record on a real domain | **Not shown yet.** The registry that trusts the real DNS root is deployed, and still empty |
| `.test` domains | Stand-ins, signed with test keys that are in this repository. Anyone can sign for them, so they prove nothing about real domains |
| TESTUSD | A test token this project issues. The account works with any Stellar token |
| Waiting period | 60 seconds here, so that a demo can show it. A company would use a day or more |
| [Varial](https://chromewebstore.google.com/detail/bcacfldlkkdogcmkkibnjlakofdplcbk) wallet (formerly Freighter) as the clerk | Built, but tested only with a simulated extension |

## On testnet

| Contract | ID |
|---|---|
| Registry, demo (trusts the test root) | [`CCA5YYIU...PZS`](https://stellar.expert/explorer/testnet/contract/CCA5YYIUIHNPLPQ5SBECOXQAFPPOSFOIO5UH7U6NIF5YOSU6HPFWCPZS) |
| Registry, real (trusts the DNS root key) | [`CCA2HKOQ...PP4`](https://stellar.expert/explorer/testnet/contract/CCA2HKOQU4JNJCBNWUHVCXTYOCKGLKDE3MCNEMYBDESF66UNYZIS2PP4) |
| Payee policy, on the demo registry | [`CCDAJSBI...4WY`](https://stellar.expert/explorer/testnet/contract/CCDAJSBIR72AYCDTLOECAZA56Z3Z6XCRZUGB3W7DQ6XKX4RIMF6DL4WY) |
| Payee policy, on the real registry | [`CDFBCNXJ...N4K`](https://stellar.expert/explorer/testnet/contract/CDFBCNXJMDOENZV7KYYGJVYNFEYLDRYPK6BOB3K6K3SP3BK6REZRUN4K) |
| Spending limit | [`CCKENBXI...MUR`](https://stellar.expert/explorer/testnet/contract/CCKENBXITP7ARBECKZ5KELPHHXTPGNWQSOQWK5AYY36T4G35JB4C6MUR) |
| Probe | [`CBSTNVYW...MNA`](https://stellar.expert/explorer/testnet/contract/CBSTNVYWXISPOYPSSXGC3M5GETQ63A4JDJCQICTBM4NLKTIFZUXKKMNA) |

Both registries run the same Wasm. Only the root key given at deployment differs, and it cannot be changed later.

One run of `make demo`, in order:

| Step | Result | Transaction |
|---|---|---|
| The admin approves acme-0bd6.test | Approved | [`7214559e`](https://stellar.expert/explorer/testnet/tx/7214559e8c956e40f098d8014c78998a7aaf20a17c9d641fbffc7d4b3d443d50) |
| The supplier's address is proven | Proven | [`3b7496ec`](https://stellar.expert/explorer/testnet/tx/3b7496ec14b990a443e0883335dbe27132d6b30d7f207270d7c70462f401b554) |
| Anyone may tell the account about it | Linked | [`578230e0`](https://stellar.expert/explorer/testnet/tx/578230e0f916cce707c6ff70b8a64948799c491f910a014154f7a7c8a8c8e185) |
| The clerk pays the supplier | Paid 100 TESTUSD | [`97133280`](https://stellar.expert/explorer/testnet/tx/97133280aa5f55d8a71cb8bd1f94d096c5a56c574267daa830c76153ab0755fe) |
| "We have a new wallet", says an email | Refused: UnknownRecipient | [`a970c204`](https://stellar.expert/explorer/testnet/tx/a970c2043102b2945c6add088879b536e59735f560fbeb5982f899eac8ddfffa) |
| The thief proves an address for acrne-0bd6.test | Proven | [`3ad43705`](https://stellar.expert/explorer/testnet/tx/3ad43705b079f09bfcc8330223bfaf8891a3cec30f1095e276f87ceaa82520f9) |
| It is a real proof, for a domain nobody approved | Refused: UnknownRecipient | [`df90f1ad`](https://stellar.expert/explorer/testnet/tx/df90f1ad56c348d00aa8a7d6f9416b2b822bd323653058a604bbaa7fa974448d) |
| The supplier really changes wallets | Proven | [`8d6f7229`](https://stellar.expert/explorer/testnet/tx/8d6f7229f99199c7aa8893e92492a5c617e47ed51f30562896df3ee37b1f240b) |
| The old address stops at once | Refused: AddressChanged | [`587b4ce3`](https://stellar.expert/explorer/testnet/tx/587b4ce3c94583e60aa379ee24e117b3801dc96550594ae91a8167188c78e4ce) |
| Anyone may tell the account about the new one | Linked | [`31af0414`](https://stellar.expert/explorer/testnet/tx/31af0414d9e860a0e575966d846a3a52074f4e73017ae8fe9bc546ba456ff256) |
| The new address has to wait | Refused: TooEarly | [`5e8d13fe`](https://stellar.expert/explorer/testnet/tx/5e8d13fe0fc2d86e4b1db61d3923a1602d0c2afa8d9a88151ffaf6d2ca473905) |
| The clerk pays the new address | Paid 100 TESTUSD | [`148f39f1`](https://stellar.expert/explorer/testnet/tx/148f39f1661567ff8606f58cdc7fce5204ccdc16b19703315151484d78b4fa63) |
| The supplier stops all payments | Proven | [`82265ae9`](https://stellar.expert/explorer/testnet/tx/82265ae9ed36262bfb28d5e5374e6bb5ec2f070961b0b000dfc37929b689f1f4) |
| Nothing can be paid until a new address is proven | Refused: NoCurrentAddress | [`456332db`](https://stellar.expert/explorer/testnet/tx/456332dba70543bd65273283593ceb0403693fad4d0ffaf880990a2cd95a148a) |

Other transactions:

| What happened | Transaction |
|---|---|
| Test domain `acme.test` proven | [`d6cc42ec`](https://stellar.expert/explorer/testnet/tx/d6cc42ecbe76668a1f2f6d0e8cff145bda2cf75ef50a5145984885e3f8ec7144) |
| Its address changed by a newer record | [`40809f5d`](https://stellar.expert/explorer/testnet/tx/40809f5d4f54502c14025bd10e58047767a40fdeff36d072cb93fd470ed8e52d) |
| Payment to a supplier's smart wallet, a `C...` address | [`a93ff3d3`](https://stellar.expert/explorer/testnet/tx/a93ff3d31599efb8ee367b2bb547c91b7c66c14299a81fb6bc28a1af74d4eca7) |
| Live `cloudflare.com` keys checked from the DNS root | [`def85217`](https://stellar.expert/explorer/testnet/tx/def852175b46ec0aa5e02eccba1c2c4cfad86930f9b5b4d255c434dd33a6682c) |
| Live `nic.online` keys checked from the DNS root | [`690408e3`](https://stellar.expert/explorer/testnet/tx/690408e3db4f3b4b909b584a59c4bee357a14579a28f810e38253a547815d83f) |

## Pay your own domain

Turn on DNSSEC at your DNS provider, add the record from step 1, and run:

```sh
make demo-live DOMAIN=example.com
```

It reads the record from live DNS, proves it on the real registry and pays it 100 test XLM. The app does the same: choose "Try it with a real domain you own". `npm start -w prover -- example.com` only fetches the proof and prints it.

To deploy your own copy and prove a test domain:

```sh
rm deployments/testnet.json         # contracts listed there are kept
scripts/deploy-testnet.sh
cargo run -p testchain -- sign acme.test G... > chain.json # any address
scripts/submit-chain.sh demo chain.json
```

## What is here

- `crates/dnssec`: `no_std` Rust library that checks a DNSSEC chain from the root key to a domain's payment record. It has no dependencies; the caller supplies SHA-256 and P-256.
- `contracts/registry`: checks a proof and stores the domain's address.
- `contracts/payee-policy`: a policy for OpenZeppelin smart accounts that allows only transfers to proven addresses of approved domains.
- `contracts/account`: the company's account, an OpenZeppelin smart account.
- `contracts/spending-limit`: OpenZeppelin's spending limit policy as a contract of its own.
- `contracts/probe`: runs the same verifier on the keys of real domains. It stores nothing.
- `contracts/common`: connects the library to Stellar's built-in SHA-256 and P-256.
- `crates/testchain`: signs complete chains with test keys.
- `prover`: TypeScript tool that fetches a chain over DNS-over-HTTPS and puts it in signing order. It does not check signatures; the library does.
- `client`: TypeScript code that the app and the demo share: opening an account, submitting proofs, paying.
- `web`: the app. Its keys are created in the browser and hold only test money.
- `demo`: the commands above. Also renews a domain's proof, which `.github/workflows/renew.yml` is set up to do every day.
- `integration-tests`: the contracts together, as built for release.

## How it is tested

- Each rule in section 5 of the spec has tests that break it and check the reason for refusal.
- Payments run through the release builds of the policy and the account. Tests check the exact reason for each refusal, and try to get around the policy: other rules, missing signatures, other token calls, removing the policy.
- Real chains for 51 signed domains, recorded from DNS, are checked by this library and by a second verifier built on [hickory-proto](https://crates.io/crates/hickory-proto). Both accept the same 34. The other 17 are signed with an RSA key too small for this library, and it refuses all of them.
- Random damage: the parser must account for every byte it accepts, no change survives without the keys, and any damaged chain that is still accepted must mean the same thing to the second verifier.

## Limits

- The supplier's domain must use DNSSEC. In October 2026 [about 5%](https://circleid.com/posts/how-dns-hosting-defaults-shape-dnssec-adoption) of domains under generic endings such as `.com` did. At many DNS providers it is one setting.
- A hacked DNS account at the supplier is delayed by the waiting period, not stopped. The same goes for stolen admin keys at the company, which can approve a domain of the thief's own.
- The registry cannot see DNS. After a supplier changes its record, someone has to submit the new one. Until then, the old address can still be paid while its old signature is valid.
- It proves who controls a domain, not the legal name behind it. The company still has to approve the right domain once.
- The DNS root and the operators of top-level domains are trusted.
- Only domains directly below a top-level domain (`acme.com`, not `acme.co.uk`).
- Only P-256 (algorithm 13) and RSA-2048 with exponent 65537 (algorithm 8). Domains whose top-level domain signs with a smaller RSA key are refused. On 23 December 2026 that included `.org`, `.io`, `.de` and `.xyz`; `.com`, `.net`, `.in` and `.online` work.

## Credits and related work

- [ENS](https://docs.ens.domains) has long checked DNSSEC inside Ethereum contracts. This is the first DNSSEC verifier we could find on Stellar. No ENS code is used here, only some of its test data.
- The account, its rules and the spending limit come from [OpenZeppelin's Stellar contracts](https://github.com/OpenZeppelin/stellar-contracts).
- [PayeeCheck](https://github.com/payeecheck/payeecheck) keeps a directory of verified domains and gives advice. Here there is no directory, and the account enforces the answer.
- Other test data comes from the RFCs and IANA. See [crates/dnssec/fixtures/README.md](crates/dnssec/fixtures/README.md).

[MIT licence](LICENSE).
