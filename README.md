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

You need Node 22.18 or later, `make`, and Rust installed with [rustup](https://rustup.rs), which picks the right version by itself. There are no environment variables to set and no wallet to bring. This one command runs the whole story on testnet, with two payments made and five refused. It takes about five minutes the first time:

```sh
make demo
```

It prints a link for every transaction. The app needs nothing more:

```sh
make web        # http://localhost:5173
```

Press "Open a test company", approve the supplier and pay it. Then try what the email on the right asks for.

The app can also say whether any real company could be paid this way. Open http://localhost:5173/#/check/paypal.com or enter another domain. A contract on testnet checks the domain's live signatures while you wait, and the page shows what is still missing. It needs no wallet and sends no transaction.

To check the code, you need [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30:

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

The registry cannot see DNS, so someone has to submit each change. A watcher does that:

```sh
make watch DOMAINS="acme.com other.net" ACCOUNT=C...
```

It reads the domains' DNS every two minutes, submits a new record as soon as it sees one, and renews proofs before they run out. It has no special rights and nobody has to trust it, because the registry checks every proof. `make demo` uses the same code when the supplier changes wallets.

Other contracts can ask the registry too. [Pay domains from your own contract](docs/integrate.md) is a one-page guide, with a working [example](examples/grant-payout/src/lib.rs) that pays grants to domains.

The full design, with every rule and attack, is in [docs/spec.md](docs/spec.md).

## What is real and what is not

| Part | Status |
|---|---|
| Contracts, transactions and refusals | Real, on testnet. The refused payments were signed, sent and stopped by the account |
| DNSSEC checks from the real root key | Real. The live keys of `cloudflare.com` and `nic.online` were checked on testnet |
| "Can this domain be paid?" page | Real. Contracts on testnet check live DNS signatures, in simulated calls that leave no transaction |
| Watcher | Real proofs on testnet for test domains. On real domains it has only met ones without a record so far |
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
| The admin approves acme-a99d.test | Approved | [`f650101d`](https://stellar.expert/explorer/testnet/tx/f650101db52b1cefeb8ada832c265d2f6aae018521dfc2f06ac4d193f80cfe4f) |
| The supplier's address is proven | Proven | [`c037270f`](https://stellar.expert/explorer/testnet/tx/c037270fe812b9fc1a4bdddce9a7ce29013295c360dcb82c6c982f28d8acfb66) |
| Anyone may tell the account about it | Linked | [`9ede350d`](https://stellar.expert/explorer/testnet/tx/9ede350dea8484a1962dc87a54234f7de44af975c558eea90ad183ac1b5b731f) |
| The clerk pays the supplier | Paid 100 TESTUSD | [`c63490e6`](https://stellar.expert/explorer/testnet/tx/c63490e6bcd7a5508b3a79f4eda9342e13c4d8becaef98163389dae93f472fad) |
| "We have a new wallet", says an email | Refused: UnknownRecipient | [`aa96dfea`](https://stellar.expert/explorer/testnet/tx/aa96dfea6a3db9dd80ecdbef9cef5da15b5172fb0bc85751bb11d6cd946e0200) |
| The thief proves an address for acrne-a99d.test | Proven | [`a8fe7339`](https://stellar.expert/explorer/testnet/tx/a8fe733977a1a663480521a71b5010aed73bc661098f8f74325cdca174525ef7) |
| It is a real proof, for a domain nobody approved | Refused: UnknownRecipient | [`72a38db8`](https://stellar.expert/explorer/testnet/tx/72a38db8e0af4924f1e7ce932621fe2b9311d940349d92153b7b1705af912842) |
| The supplier really changes wallets. A watcher sees it | Proven | [`28f0a089`](https://stellar.expert/explorer/testnet/tx/28f0a089dcb9e76e8d76d33262296fa289b785bce86eddfbcb83998ef6d43120) |
| It tells the account about the new address | Linked | [`d66ddda1`](https://stellar.expert/explorer/testnet/tx/d66ddda1572d5bcdf9bbe8054abf343dd502684be4e3c24858ec2327ac689415) |
| The old address stops at once | Refused: AddressChanged | [`a64ce5d0`](https://stellar.expert/explorer/testnet/tx/a64ce5d06eb278e9f15c899823157a4bf5638848ee2b50053be70cd9e093d174) |
| The new address has to wait | Refused: TooEarly | [`726877c0`](https://stellar.expert/explorer/testnet/tx/726877c0f36e58837ec2af4524aba9bcac48491f6957dfe622b9d8dc70b3b610) |
| The clerk pays the new address | Paid 100 TESTUSD | [`d5d7f079`](https://stellar.expert/explorer/testnet/tx/d5d7f07992cf8458c655bede56b9bfb06d0fc49d405cac14e34cc8e5f92ed362) |
| The supplier stops all payments | Proven | [`d75f713d`](https://stellar.expert/explorer/testnet/tx/d75f713d9ad98c1ca14960ccc5013ea194ecbbaf1fb5e5e224241e178911a029) |
| Nothing can be paid until a new address is proven | Refused: NoCurrentAddress | [`25ec9820`](https://stellar.expert/explorer/testnet/tx/25ec98209cf618ca9bd1a08f56dc25f5268cce929f97d07c96c44b63a3a55112) |

Other transactions:

| What happened | Transaction |
|---|---|
| Test domain `acme.test` proven | [`d6cc42ec`](https://stellar.expert/explorer/testnet/tx/d6cc42ecbe76668a1f2f6d0e8cff145bda2cf75ef50a5145984885e3f8ec7144) |
| Its address changed by a newer record | [`40809f5d`](https://stellar.expert/explorer/testnet/tx/40809f5d4f54502c14025bd10e58047767a40fdeff36d072cb93fd470ed8e52d) |
| Payment to a supplier's smart wallet, a `C...` address | [`a93ff3d3`](https://stellar.expert/explorer/testnet/tx/a93ff3d31599efb8ee367b2bb547c91b7c66c14299a81fb6bc28a1af74d4eca7) |
| The example contract pays a grant to `acme.test` | [`977d0a3c`](https://stellar.expert/explorer/testnet/tx/977d0a3c5c0e2731b90ae50fa39f6bffdc71fd75e9cdfcc3496ed24befeae77a) |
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
- `demo`: the commands above, and the watcher. `.github/workflows/renew.yml` runs it every two hours to keep a domain's proof valid.
- `examples/grant-payout`: a contract that pays domains, for others to copy.
- `integration-tests`: the contracts together, as built for release.

## How it is tested

- Each rule in section 5 of the spec has tests that break it and check the reason for refusal.
- Payments run through the release builds of the policy and the account. Tests check the exact reason for each refusal, and try to get around the policy: other rules, missing signatures, other token calls, removing the policy.
- Real chains for 51 signed domains, recorded from DNS, are checked by this library and by a second verifier built on [hickory-proto](https://crates.io/crates/hickory-proto). Both accept the same 34. The other 17 are signed with an RSA key too small for this library, and it refuses all of them.
- Random damage: the parser must account for every byte it accepts, no change survives without the keys, and any damaged chain that is still accepted must mean the same thing to the second verifier.

## Limits

- The supplier's domain must use DNSSEC. In October 2026 [about 5%](https://circleid.com/posts/how-dns-hosting-defaults-shape-dnssec-adoption) of domains under generic endings such as `.com` did. At many DNS providers it is one setting.
- A hacked DNS account at the supplier is delayed by the waiting period, not stopped. The same goes for stolen admin keys at the company, which can approve a domain of the thief's own.
- The registry cannot see DNS. After a supplier changes its record, someone has to submit the new one. Until then, the old address can still be paid while its old signature is valid. The watcher shortens this to minutes for as long as someone runs it.
- Deleting the record does not stop payments while its old signature is valid, because the registry has no proof that a record is gone. Publishing `addr=none` does.
- It proves who controls a domain, not the legal name behind it. The company still has to approve the right domain once.
- The DNS root and the operators of top-level domains are trusted.
- Only domains directly below a top-level domain (`acme.com`, not `acme.co.uk`).
- Only P-256 (algorithm 13) and RSA-2048 with exponent 65537 (algorithm 8). Domains whose top-level domain signs with a smaller RSA key are refused. On 23 December 2026 that included `.org`, `.io`, `.de` and `.xyz`; `.com`, `.net`, `.in`, `.online`, `.nl` and `.ch` work.

## Credits and related work

- [ENS](https://docs.ens.domains) has long checked DNSSEC inside Ethereum contracts. This is the first DNSSEC verifier we could find on Stellar. No ENS code is used here, only some of its test data.
- The account, its rules and the spending limit come from [OpenZeppelin's Stellar contracts](https://github.com/OpenZeppelin/stellar-contracts).
- [PayeeCheck](https://github.com/payeecheck/payeecheck) keeps a directory of verified domains and gives advice. Here there is no directory, and the account enforces the answer.
- Other test data comes from the RFCs and IANA. See [crates/dnssec/fixtures/README.md](crates/dnssec/fixtures/README.md).

[MIT licence](LICENSE).
