# Pay a Domain

**Pay `acme.com`, not `GB7X...`.** A company account on Stellar that pays a supplier only at the address the supplier's own domain has published. A contract checks the domain's DNSSEC signatures itself, starting from the DNS root key. If an email says "we changed our wallet", the account refuses to pay.

**Live app, on Stellar testnet:** https://yashsharma22003.github.io/pay-a-domain/

![The account refuses to pay an address that came from an email](docs/images/refused.png)

Built for Stellar Hacks: Full Orbit (December 2026). It runs on Stellar testnet and is unaudited. **A real domain has been paid:** on 29 December 2026 a company account sent 25 test XLM to `clabs-ether.online`, after a contract had checked all six signatures from the DNS root key down ([transaction](https://stellar.expert/explorer/testnet/tx/8aff756fb6da5a331c3a3259f60dd70db401492f39fe6d9aa38b9230bef7fd55)). The domain belongs to this project. [What is real and what is not](#what-is-real-and-what-is-not) has the details.

![A clerk pays clabs-ether.online 25 test XLM, and the account checks the domain's signatures first](docs/images/paid.png)

## Why believe it

- **Nobody can change the rules.** The registry has no admin and no upgrade function. The company's own admins cannot send tokens around the payee policy.
- **The code on testnet is this code.** `make compare` builds every contract, asks testnet what it runs, and finds the same Wasm.
- **A second verifier agrees.** On recorded data from 51 real domains, ours and one built on a standard DNS library accept the same 34 and refuse the same 17.
- **The refusals are on the ledger.** One command makes two payments and has six others refused, each a [transaction you can open](#on-testnet).
- **Each rule and attack names its test** in the [spec](docs/spec.md#7-attacks).

## Who it is for

Finance teams that pay suppliers in stablecoins, and the suppliers who want to be paid at the right address.

Business email compromise cost its victims [over $3 billion in 2025](https://therecord.media/cyber-fraud-surges-to-17-billion-fbi-ic3), according to the FBI. That counts all payments, not only crypto. One common version is a single email with new payment details. A token transfer is hard to take back, so the check has to come first.

| Someone writes "please use our new wallet" | List of approved addresses | Pay a Domain |
|---|---|---|
| It is a scam | The employee is fooled and updates the list | Refused. The domain still publishes the old address |
| It is true | The employee has to find out and update the list | The domain publishes the new address, and it can be paid after a waiting period |

**Why not a Stellar federation address?** Names like `billing*acme.com` are looked up on a web server, and the payer has to trust the answer. A contract cannot make that check. DNSSEC records carry signatures, so here the paying account can refuse on its own, whatever the app or the employee says.

## How to run

The app is live, so nothing has to be installed. To look around first, open the [company that paid `clabs-ether.online`](https://yashsharma22003.github.io/pay-a-domain/#/company/CBGLHZETAMZJZ77CCTUTNH2EKQKPLQRGBUJB5GZCT4JVYJLPRLKHQEJP/clabs-ether.online), without a wallet. Its list of payments covers the last seven days, and the [transaction](https://stellar.expert/explorer/testnet/tx/8aff756fb6da5a331c3a3259f60dd70db401492f39fe6d9aa38b9230bef7fd55) stays on the explorer. The app has a page for each person, and each uses their own [Varial](https://chromewebstore.google.com/detail/bcacfldlkkdogcmkkibnjlakofdplcbk) wallet (formerly Freighter), set to Test Net:

| Who | Where they start | What they do |
|---|---|---|
| Supplier | [Get paid at your domain](https://yashsharma22003.github.io/pay-a-domain/#/get-paid) | Checks the domain, adds the DNS record, puts the proof on Stellar |
| Admin | [Open a company account](https://yashsharma22003.github.io/pay-a-domain/#/open) | Names the clerks, the daily limit and any other admins, adds money, approves domains, stops a changed address |
| Clerk | The link from the admin | Pays an approved domain |
| Reviewer | The same link, without a wallet | Sees the suppliers, payments, limits and people, read from the ledger |

One person can try this with two browser profiles, each with its own wallet. The pages can fetch test XLM. Test USDC comes from [Circle's faucet](https://faucet.circle.com). [docs/journeys.md](docs/journeys.md) describes each role's steps and says which of them have been run, and how.

To see whether a company could be paid this way, [check its domain](https://yashsharma22003.github.io/pay-a-domain/#/check/paypal.com). A contract on testnet checks the live signatures while you wait. It needs no wallet and sends no transaction.

No command here needs an environment variable, a key or an account. Two are optional, for the watcher: `DNS_RESOLVER` picks another DNS service, and `WEBHOOK` posts warnings to a chat tool.

To run the app on your computer you need Node 22.18 or later and `make`:

```sh
make web        # http://localhost:5173
```

A scripted run on testnet makes two payments and has six others refused, with a link for each transaction. One program plays every role, with test domains, so it shows what the contracts do and not what a person would. It needs Rust, installed with [rustup](https://rustup.rs), and about five minutes the first time:

```sh
make demo
```

To check the code, you need [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30:

```sh
make test                           # includes a real .com chain recorded on 2026-12-22
make fuzz                           # a longer random-input run
make budget                         # measures one proof in the built contract
make compare                        # the build is the same Wasm that runs on testnet
make browser-test                   # four people in four browsers, on testnet
make coverage                       # lines of the verifier and registry that tests reach
scripts/test-live.sh cloudflare.com # fetches a chain now and verifies it now
```

## How it works

```mermaid
flowchart LR
  dns["Supplier's DNS<br/>signed record"] -->|"six signatures,<br/>brought by anyone"| registry["Registry<br/>checks them from<br/>the DNS root key"]
  admins[Company admins] -->|"approve or stop<br/>acme.com"| policy
  clerk[Clerk] -->|transfer| account[Company account]
  account -->|"may this address<br/>be paid?"| policy[Payee policy]
  policy -->|"address of<br/>acme.com?"| registry
  account -->|"only if yes"| supplier[Supplier's wallet]
```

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

### When a supplier's address changes

The change may be real, or someone may have broken into the supplier's DNS. The signatures look the same, so a person has to decide, and the waiting period gives them the time.

![An open company page warns that clabs-ether.online changed its address, 24 hours before the account can pay the new one](docs/images/changed.png)

This is one of the two real changes of `clabs-ether.online`. The open page showed the warning by itself, and the admin [stopped the domain](https://stellar.expert/explorer/testnet/tx/9e46f83b538f4c8553509e305849204e0c453ee2d6078aff4d6db3968ad2cda1).

- **The company's page** shows the old address, the new one and the time left. Admins get a button to stop paying the domain.
- **The watcher** prints the same warning. Add `WEBHOOK=https://...` to have it posted to a chat tool such as Slack. It also warns if someone else submitted the change.
- **Stopping** takes the admins' signatures and works at once. If they approve the domain again later, the wait starts over.

Other contracts can ask the registry too. [Pay domains from your own contract](docs/integrate.md) is a one-page guide, with a working [example](examples/grant-payout/src/lib.rs) that pays grants to domains.

The full design, with every rule and attack, is in [docs/spec.md](docs/spec.md).

## What is real and what is not

| Part | Status |
|---|---|
| Contracts, transactions and refusals | Real, on testnet. The refused payments of the scripted run were signed, sent and stopped by the account |
| DNSSEC checks from the real root key | Real. The live keys of `cloudflare.com` and `nic.online` were checked on testnet |
| The app | It has no test domains, no keys of its own and no simulated roles. People, limits, suppliers and payments are read from the ledger |
| Varial wallet | Run with the real extension, built from its public source: opening an account, adding XLM and Circle's test USDC, approving `cloudflare.com`, two admins signing together, changing the daily limit, stopping a domain that changed its address, and a clerk's payments: to `clabs-ether.online` in XLM and in USDC, which succeeded, and to a bare address, which was refused |
| Payment record on a real domain | Real. `clabs-ether.online` is proven in the registry that trusts the DNS root key, and has been paid. It is our own domain; no other company has published a record yet |
| Waiting period | One day, or 60 seconds to try it out. The admin chooses when opening the account. The one-day policy is on testnet, and no payment has waited a full day yet |
| Watcher | It follows `clabs-ether.online`. That domain changed its address twice on 29 December 2026. Each time the watcher proved the new one, warned about it and told the company account |
| `.test` domains and TESTUSD | Used by the tests, `make demo` and the scheduled watcher, never by the app. The keys that sign these domains are in this repository, so they prove nothing about real domains |

[docs/when-something-goes-wrong.md](docs/when-something-goes-wrong.md) is a plan for the company that uses it.

[docs/not-yet-real.md](docs/not-yet-real.md) lists what each open point needs, and what a company would still miss.

## On testnet

| Contract | ID |
|---|---|
| Registry, demo (trusts the test root) | [`CCA5YYIU...PZS`](https://stellar.expert/explorer/testnet/contract/CCA5YYIUIHNPLPQ5SBECOXQAFPPOSFOIO5UH7U6NIF5YOSU6HPFWCPZS) |
| Registry, real (trusts the DNS root key) | [`CCA2HKOQ...PP4`](https://stellar.expert/explorer/testnet/contract/CCA2HKOQU4JNJCBNWUHVCXTYOCKGLKDE3MCNEMYBDESF66UNYZIS2PP4) |
| Payee policy, on the demo registry, 60 seconds | [`CCDAJSBI...4WY`](https://stellar.expert/explorer/testnet/contract/CCDAJSBIR72AYCDTLOECAZA56Z3Z6XCRZUGB3W7DQ6XKX4RIMF6DL4WY) |
| Payee policy, on the real registry, one day | [`CBE5CYIE...GFJH`](https://stellar.expert/explorer/testnet/contract/CBE5CYIEN444CLJU6PSUPXMEVUWSFTCUTIRXGZDXPCSNOHJIDLLDGFJH) |
| Payee policy, on the real registry, 60 seconds | [`CDFBCNXJ...N4K`](https://stellar.expert/explorer/testnet/contract/CDFBCNXJMDOENZV7KYYGJVYNFEYLDRYPK6BOB3K6K3SP3BK6REZRUN4K) |
| Spending limit | [`CCKENBXI...MUR`](https://stellar.expert/explorer/testnet/contract/CCKENBXITP7ARBECKZ5KELPHHXTPGNWQSOQWK5AYY36T4G35JB4C6MUR) |
| Probe | [`CBSTNVYW...MNA`](https://stellar.expert/explorer/testnet/contract/CBSTNVYWXISPOYPSSXGC3M5GETQ63A4JDJCQICTBM4NLKTIFZUXKKMNA) |

Both registries run the same Wasm, and so do the three policies. They differ only in the root key, or the waiting period, given at deployment. Neither can be changed later.

One scripted run of `make demo` with test domains, in order:

| Step | Result | Transaction |
|---|---|---|
| The admin approves acme-ba35.test | Approved | [`d5e6b913`](https://stellar.expert/explorer/testnet/tx/d5e6b91332f06706e058d36dd6f575bc281872b649f1882c4ce9f9a265902b96) |
| The supplier's address is proven | Proven | [`a6842c24`](https://stellar.expert/explorer/testnet/tx/a6842c240b3e5e50bca7d1ede5caf8a71b8ca5280b1ef346950d8da808d0d3a6) |
| Anyone may tell the account about it | Linked | [`114c0e77`](https://stellar.expert/explorer/testnet/tx/114c0e77dec411b6871e54de409c3372ed096d8379daa001d1f4ce016f27d522) |
| The clerk pays the supplier | Paid 100 TESTUSD | [`6ed230d9`](https://stellar.expert/explorer/testnet/tx/6ed230d92f990a4f84b74be03359f563f4641627f1b0eb9e9c6609f7cacff01d) |
| "We have a new wallet", says an email | Refused: UnknownRecipient | [`cf7e5549`](https://stellar.expert/explorer/testnet/tx/cf7e5549895aa57e611c7fadecccb6d6006d405607cfaf078bacaac10b60bfe7) |
| The thief proves an address for acrne-ba35.test | Proven | [`597e0cae`](https://stellar.expert/explorer/testnet/tx/597e0cae3889b17bd97db329755f647b84c691da2a19474dda810e88a5ff76c9) |
| It is a real proof, for a domain nobody approved | Refused: UnknownRecipient | [`a3660c5e`](https://stellar.expert/explorer/testnet/tx/a3660c5e2ca6c74d3cb4c9365c22bbd0609efe634f7b1ef487b724da345be13a) |
| The supplier really changes wallets. A watcher sees it | Proven | [`aadd2708`](https://stellar.expert/explorer/testnet/tx/aadd270840b493159ef2443fdda55fd172b561e617ac204ff8251c0e7d6d5ee6) |
| It tells the account about the new address | Linked | [`8d376827`](https://stellar.expert/explorer/testnet/tx/8d37682783a99a439c27194b833084dd3a16f692b37f43ba4d1b30e63ce110b6) |
| The old address stops at once | Refused: AddressChanged | [`687eae19`](https://stellar.expert/explorer/testnet/tx/687eae19c24bec3b9f67828793994c4aa46bad61bc8a6d0dd2e714422db06c4c) |
| The new address has to wait | Refused: TooEarly | [`3dbb98d5`](https://stellar.expert/explorer/testnet/tx/3dbb98d5beb8f9a802d51bcba69e0152f9b845202b9f578ecbe65dae09b4b133) |
| The clerk pays the new address | Paid 100 TESTUSD | [`c043a2ba`](https://stellar.expert/explorer/testnet/tx/c043a2ba54e556a414686cb34cfb8cdf0797ae39f9bd9e23c572786c41146cd8) |
| The supplier stops all payments | Proven | [`bec2c383`](https://stellar.expert/explorer/testnet/tx/bec2c3838d3b31e760d90c2f92181f48955bb3cca142d45e853603f8c80c7317) |
| Nothing can be paid until a new address is proven | Refused: NoCurrentAddress | [`b843ed5f`](https://stellar.expert/explorer/testnet/tx/b843ed5f37a718f50b65870221795b72a865ab4089ae065a3fdacf42f79da035) |
| A thief gets into the supplier's DNS and publishes an address | Proven | [`37e2c403`](https://stellar.expert/explorer/testnet/tx/37e2c403b05c1abd2e68cddd8f05096319f2b5aff84068085514ec33b2e6f99d) |
| It tells the account about the new address | Linked | [`9e3b6852`](https://stellar.expert/explorer/testnet/tx/9e3b68520207401325d6b2664d399d3e17cf06ba125d9eef761836171ddcae48) |
| The admin saw the warning and stops the domain | Removed | [`313145f7`](https://stellar.expert/explorer/testnet/tx/313145f78e219a6c1bd744922ce7a44f93b601c1924fd6f0c1004e34923ee0a8) |
| The thief gets nothing, now or after the wait | Refused: DomainNotApproved | [`da977758`](https://stellar.expert/explorer/testnet/tx/da977758e6ec15ce891848d1b81e74116a131979078b3a113bd8eb3916936e4b) |

Other transactions:

| What happened | Transaction |
|---|---|
| Test domain `acme.test` proven | [`d6cc42ec`](https://stellar.expert/explorer/testnet/tx/d6cc42ecbe76668a1f2f6d0e8cff145bda2cf75ef50a5145984885e3f8ec7144) |
| Its address changed by a newer record | [`40809f5d`](https://stellar.expert/explorer/testnet/tx/40809f5d4f54502c14025bd10e58047767a40fdeff36d072cb93fd470ed8e52d) |
| Payment to a supplier's smart wallet, a `C...` address | [`a93ff3d3`](https://stellar.expert/explorer/testnet/tx/a93ff3d31599efb8ee367b2bb547c91b7c66c14299a81fb6bc28a1af74d4eca7) |
| The example contract pays a grant to `acme.test` | [`977d0a3c`](https://stellar.expert/explorer/testnet/tx/977d0a3c5c0e2731b90ae50fa39f6bffdc71fd75e9cdfcc3496ed24befeae77a) |
| `clabs-ether.online` proven from the DNS root key | [`ea811135`](https://stellar.expert/explorer/testnet/tx/ea8111350f71ef3433630e1b9d5f916481471d0b7defdb910e6929a4f95dea92) |
| A company approves it | [`1a61f8b1`](https://stellar.expert/explorer/testnet/tx/1a61f8b168a2ad1d420772240c028e2cfcdd3c656dacab64a38ab204759e2b89) |
| The company's account is told its address | [`8ed7df0b`](https://stellar.expert/explorer/testnet/tx/8ed7df0bb2827cc1b77733c4f7fcef480b5d19b88f48729a929fe21ecead95dc) |
| A clerk pays it 25 XLM, with the real Varial extension | [`8aff756f`](https://stellar.expert/explorer/testnet/tx/8aff756fb6da5a331c3a3259f60dd70db401492f39fe6d9aa38b9230bef7fd55) |
| The domain changes its address. The watcher sees it | [`cd007f0d`](https://stellar.expert/explorer/testnet/tx/cd007f0d8cca94d4a24b90600fb48a2e6ebac11f7a3433ddeae890a9d11922e0) |
| A clerk pays the new address 20 of Circle's test USDC | [`deef5a34`](https://stellar.expert/explorer/testnet/tx/deef5a34228019dafc45975460548825957552a01ad1e2a953bf40bdc741bd04) |
| The domain changes its address again. The watcher sees it | [`626accea`](https://stellar.expert/explorer/testnet/tx/626accea3aac055b3138277e729c6179fb5bc2e51867353eb5ec1018c7e3efa8) |
| An admin sees the warning and stops the domain, with the real extension | [`9e46f83b`](https://stellar.expert/explorer/testnet/tx/9e46f83b538f4c8553509e305849204e0c453ee2d6078aff4d6db3968ad2cda1) |
| Two admins, two Varial wallets, approve a domain together | [`3fb0b250`](https://stellar.expert/explorer/testnet/tx/3fb0b250968a0822f6b28d13ff96798a10e66486bcd3097ea2e92be9bb4f22ac) |
| They change the daily limit | [`8b5aa0b4`](https://stellar.expert/explorer/testnet/tx/8b5aa0b457a3b98433791898a9aa92da260a5274c7e37d8db5244b95bc7effd9) |
| Live `cloudflare.com` keys checked from the DNS root | [`def85217`](https://stellar.expert/explorer/testnet/tx/def852175b46ec0aa5e02eccba1c2c4cfad86930f9b5b4d255c434dd33a6682c) |
| Live `nic.online` keys checked from the DNS root | [`690408e3`](https://stellar.expert/explorer/testnet/tx/690408e3db4f3b4b909b584a59c4bee357a14579a28f810e38253a547815d83f) |

## Pay your own domain

Turn on DNSSEC at your DNS provider and open the [supplier's page](https://yashsharma22003.github.io/pay-a-domain/#/get-paid). It shows the record to add and puts the proof on Stellar with your own wallet. A company can then approve and pay the domain. `npm start -w prover -- example.com` only fetches the proof and prints it.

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
- `client`: TypeScript code that the app and the demo share: opening an account, reading a company from the ledger, submitting proofs, paying.
- `web`: the app. It holds no keys: every signature comes from the visitor's wallet. The pattern beside a payment is drawn from the address, one strand for each checked signature. It is decoration, and nothing relies on it.
- `demo`: the commands above, and the watcher. `.github/workflows/renew.yml` runs it on a schedule to keep the proof of `clabs-ether.online` valid. It asks for every two hours, and GitHub has started it every five to seven.
- `examples/grant-payout`: a contract that pays domains, for others to copy.
- `integration-tests`: the contracts together, as built for release.

## How it is tested

- Each rule in section 5 of the spec has tests that break it and check the reason for refusal.
- Payments run through the release builds of the policy and the account. Tests check the exact reason for each refusal, and try to get around the policy: other rules, missing signatures, other token calls, removing the policy.
- Real chains for 51 signed domains, recorded from DNS, are checked by this library and by a second verifier built on [hickory-proto](https://crates.io/crates/hickory-proto). Both accept the same 34. The other 17 are signed with an RSA key too small for this library, and it refuses all of them.
- Tests reach 98.8% of the lines of the verifier and the registry (`make coverage`).
- A supplier, an admin, a clerk and a reviewer use the app in four separate browsers, on testnet. The supplier proves a domain, the admin approves it, the clerk pays, a scam address is refused, and a changed address is stopped in time. In a second test, two admins sign everything together and change the daily limit. Both tests replace the wallet extension and DNS with stand-ins, which are not in the published app.
- Random damage: the parser must account for every byte it accepts, no change survives without the keys, and any damaged chain that is still accepted must mean the same thing to the second verifier.

## Limits

- The supplier's domain must use DNSSEC. In October 2026 [about 5%](https://circleid.com/posts/how-dns-hosting-defaults-shape-dnssec-adoption) of domains under generic endings such as `.com` did. At many DNS providers it is one setting.
- A hacked DNS account at the supplier is delayed by the waiting period, not stopped. Someone has to read the warning and act on it in time. The app finds a supplier's earlier address on the ledger, and only if it was used in the last seven days. The same delay is all there is for stolen admin keys at the company, which can approve a domain of the thief's own.
- The registry cannot see DNS. After a supplier changes its record, someone has to submit the new one, and public DNS servers can give out the old one for as long as an hour. Until then, the old address can still be paid while its old signature is valid. The watcher submits a change at the first sight of it, for as long as someone runs it. In our two real changes that took about three minutes, and at least 13.
- Deleting the record does not stop payments while its old signature is valid, because the registry has no proof that a record is gone. Publishing `addr=none` does.
- It proves who controls a domain, not the legal name behind it. The company still has to approve the right domain once.
- **Money leaves an account in one way only:** a payment to a proven address of an approved domain, up to the daily limit. A company should approve a domain of its own on day one. Then it can still move its money out if an admin key is lost, because admin actions need every admin. It can also [set up a backup key](docs/spec.md#13-lost-keys-and-money-that-gets-stuck).
- **If the registry stops accepting proofs, money in the accounts is stuck** after at most seven days. That has a likely date. The root signs with RSA-2048 today, and that is the only RSA size the verifier accepts. ICANN [plans](https://itp.cdn.icann.org/en/files/domain-name-system-dns-engineering/proposal-for-root-zone-ksk-algorithm-rollover-03-02-2026-en.pdf) to cut one of the root's keys to 1536 bits early in its next key change, and [expects to be ready](https://itp.cdn.icann.org/en/files/domain-name-system-dns-engineering/summary-report-proposed-root-ksk-algorithm-rollover-04-05-2026-en.pdf) to start in the second quarter of 2027. The registry on testnet would then refuse every real domain. The plan is not final.
- The app reads suppliers and payments from the public node's last seven days. Older ones are on Stellar's explorers. A domain approved earlier can still be paid.
- With several admins, every admin has to sign every admin action. The first one signs and sends the others a link, which works for about a day. There is no "two of three", so one lost key blocks them all.
- Changing the daily limit takes two actions: the new limit is added, then the old one is removed. Today's spending starts again from zero under the new limit.
- The waiting period cannot be changed after the account is opened.
- The app works with Varial only, so signing needs a computer.
- The DNS root and the operators of top-level domains are trusted.
- Only domains directly below a top-level domain (`acme.com`, not `acme.co.uk`).
- Only P-256 (algorithm 13) and RSA-2048 with exponent 65537 (algorithm 8). Domains whose top-level domain signs with a smaller RSA key are refused. On 23 December 2026 that included `.org`, `.io`, `.de` and `.xyz`; `.com`, `.net`, `.in`, `.online`, `.nl` and `.ch` work.

## Before mainnet

1. Accept the root's 1536-bit RSA key, and add a way to follow new root keys that needs no trusted admin. Until then no account should hold real money.
2. Give accounts a way to move to a newer registry, with a long wait that every admin can see.
3. An independent audit of the verifier, the policy and the account.
4. A trial with one company and a few of its suppliers. Nobody outside the project has used this yet.

## Credits and related work

- [ENS](https://docs.ens.domains/registry/dns) has long checked DNSSEC inside Ethereum contracts. No ENS code is used here, only some of its test data.
- [Loaf](https://github.com/subheeksh5599/loaf), started in the same week, also checks DNSSEC inside a Stellar contract. It is for customers who pay a website, and it accepts more kinds of keys, so more domains. Pay a Domain is for a company that has to control its own employees: the account itself refuses any payment that is not to an approved, proven domain. No Loaf code is used here.
- The account, its rules and the spending limit come from [OpenZeppelin's Stellar contracts](https://github.com/OpenZeppelin/stellar-contracts).
- [PayeeCheck](https://github.com/payeecheck/payeecheck) keeps a directory of verified domains and gives advice. Here there is no directory, and the account enforces the answer.
- DNS has had its own [`WALLET` record type](https://www.iana.org/assignments/dns-parameters/dns-parameters.xhtml), number 262, since 2024, and [TYPE/262](https://github.com/Type262/262) uses it to send funds to domains on other chains. We read a TXT record because any DNS provider can add one. Reading `WALLET` too would need a new registry.
- Other test data comes from the RFCs and IANA. See [crates/dnssec/fixtures/README.md](crates/dnssec/fixtures/README.md).

[MIT licence](LICENSE).
