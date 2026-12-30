# Pay a Domain

**Pay `acme.com`, not `GB7X...`.** A company account on Stellar that pays a supplier only at the address the supplier's own domain has published. A contract checks the domain's DNSSEC signatures itself, starting from the DNS root key. If an email says "we changed our wallet", the account refuses to pay.

**Live app, on Stellar testnet:** https://yashsharma22003.github.io/pay-a-domain/

![The account refuses to pay an address that came from an email](docs/images/refused.png)

Built for Stellar Hacks: Full Orbit (December 2026). It runs on Stellar testnet and is unaudited. **A real domain has been paid:** on 29 December 2026 a company account sent 25 test XLM to `clabs-ether.online`, after a contract had checked all six signatures from the DNS root key down ([transaction](https://stellar.expert/explorer/testnet/tx/abc98fb0dde29a9b077b4cd816ff3993df837f75472115c48902265f278f635e)). The domain belongs to this project. [What is real and what is not](#what-is-real-and-what-is-not) has the details.

![A clerk pays clabs-ether.online 25 test XLM, and the account checks the domain's signatures first](docs/images/paid.png)

## Why believe it

- **Nobody can change the rules.** The registry has no admin and no upgrade function. The company's own admins cannot send tokens around the payee policy.
- **The code on testnet is this code.** `make compare` builds every contract, asks testnet what it runs, and finds the same Wasm.
- **A second verifier agrees.** On recorded data from 57 real domains, ours and one built on a standard DNS library accept every one.
- **The refusals are on the ledger.** One command makes two payments and has six others refused, each a [transaction you can open](#on-testnet).
- **You can try it now, without a wallet.** Ask a [company account](https://yashsharma22003.github.io/pay-a-domain/#/company/CD7Y67NI3WCRWNQDV36LLQ2NN6YKGPIFZYHHEPKV2Z2FBU5QEDYE5P5G) to pay any address, and it answers.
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

The app is live, so nothing has to be installed. To look around first, open the [company that paid `clabs-ether.online`](https://yashsharma22003.github.io/pay-a-domain/#/company/CD7Y67NI3WCRWNQDV36LLQ2NN6YKGPIFZYHHEPKV2Z2FBU5QEDYE5P5G), without a wallet, and try to get money out of it: enter any Stellar address, and the account answers. Nothing is sent. Its list of payments covers the last seven days, and the [transaction](https://stellar.expert/explorer/testnet/tx/abc98fb0dde29a9b077b4cd816ff3993df837f75472115c48902265f278f635e) stays on the explorer. The app has a page for each person, and each uses their own [Varial](https://chromewebstore.google.com/detail/bcacfldlkkdogcmkkibnjlakofdplcbk) wallet (formerly Freighter), set to Test Net:

| Who | Where they start | What they do |
|---|---|---|
| Supplier | [Get paid at your domain](https://yashsharma22003.github.io/pay-a-domain/#/get-paid) | Checks the domain, adds the DNS record, puts the proof on Stellar |
| Admin | [Open a company account](https://yashsharma22003.github.io/pay-a-domain/#/open) | Names the clerks, the daily limit and any other admins, adds money, approves domains, stops a changed address |
| Clerk | The link from the admin | Pays an approved domain |
| Reviewer | The same link, without a wallet | Sees the suppliers, payments, limits and people, read from the ledger, and asks the account whether it would pay an address |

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
| DNSSEC checks from the real root key | Real. The live keys of `cloudflare.com`, `ietf.org`, `nic.ar` and `nic.pg` were checked on testnet |
| The app | It has no test domains, no keys of its own and no simulated roles. People, limits, suppliers and payments are read from the ledger. Without a wallet, the account's answer to a payment comes from the network's preview: Stellar runs the account's own checks and sends nothing |
| Varial wallet | Run with the real extension, built from its public source: opening an account, adding XLM and Circle's test USDC, approving `cloudflare.com`, two admins signing together, changing the daily limit, stopping a domain that changed its address, and a clerk's payments: to `clabs-ether.online` in XLM and in USDC, which succeeded, and to a bare address, which was refused |
| Payment record on a real domain | Real. `clabs-ether.online` is proven in the registry that trusts the DNS root key, and has been paid. It is our own domain; no other company has published a record yet |
| Waiting period | One day, or 60 seconds to try it out. The admin chooses when opening the account. Both have run on testnet: a clerk [paid `clabs-ether.online` 20 XLM](https://stellar.expert/explorer/testnet/tx/f54d8fc2178634bdfb104a31fe2610169c457ef289a9375f0307b9681ac9ed05) one day after the domain was approved |
| Watcher | It follows `clabs-ether.online`. That domain changed its address twice on 29 December 2026. Each time the watcher proved the new one, warned about it and told the company account |
| `.test` domains and TESTUSD | Used by the tests, `make demo` and the scheduled watcher, never by the app. The keys that sign these domains are in this repository, so they prove nothing about real domains |

[docs/when-something-goes-wrong.md](docs/when-something-goes-wrong.md) is a plan for the company that uses it.

[docs/not-yet-real.md](docs/not-yet-real.md) lists what each open point needs, and what a company would still miss.

## On testnet

| Contract | ID |
|---|---|
| Registry, demo (trusts the test root) | [`CAC7LROB...FIBO`](https://stellar.expert/explorer/testnet/contract/CAC7LROBHOEWDB5K4NTLD3KJKQ2CC227MP5DVIJUFR6AYXO2ZZHUFIBO) |
| Registry, real (trusts the DNS root key) | [`CDZK3OGA...3GRS`](https://stellar.expert/explorer/testnet/contract/CDZK3OGALQDY27PP5MATOV2ILAUASJLTUV3J47SZOOIGKOHVPGIR3GRS) |
| Payee policy, on the demo registry, 60 seconds | [`CBFF3V2Z...RXXQ`](https://stellar.expert/explorer/testnet/contract/CBFF3V2ZWCC6RYZZXIAQGAB23G3IEZYKK4A3YQXLO23WHQX6G25BRXXQ) |
| Payee policy, on the real registry, one day | [`CAC2PI54...746V`](https://stellar.expert/explorer/testnet/contract/CAC2PI54ZQ3YUELTUEXULLOFOM7YDSUQ4AA3UEZQ42XFPZAIO3YI746V) |
| Payee policy, on the real registry, 60 seconds | [`CBQXZMYG...2GVZ`](https://stellar.expert/explorer/testnet/contract/CBQXZMYGJRV2CAGDMOMTOJEKHEK77PBFVX6AXG5SMM5XRN4UKT7J2GVZ) |
| Spending limit | [`CCKENBXI...6MUR`](https://stellar.expert/explorer/testnet/contract/CCKENBXITP7ARBECKZ5KELPHHXTPGNWQSOQWK5AYY36T4G35JB4C6MUR) |
| Probe | [`CCIPARIH...ZSCE`](https://stellar.expert/explorer/testnet/contract/CCIPARIHRQXFTBNCZCWHDXIVFRTARJWH2T5RXPBEGXFS5JJXJGTOZSCE) |

Both registries run the same Wasm, and so do the three policies. They differ only in the root key, or the waiting period, given at deployment. Neither can be changed later.

One scripted run of `make demo` with test domains, in order:

| Step | Result | Transaction |
|---|---|---|
| The admin approves acme-4a2d.test | Approved | [`0bcb3fed`](https://stellar.expert/explorer/testnet/tx/0bcb3feddc0a0b9cfe0e8a349254d048ab7f49942ef33e885a22445c4f07e217) |
| The supplier's address is proven | Proven | [`5286ab83`](https://stellar.expert/explorer/testnet/tx/5286ab83aab698dc769564448bf71409627869d5c7a074f64f00a9858358bcd3) |
| Anyone may tell the account about it | Linked | [`f2ca0e8d`](https://stellar.expert/explorer/testnet/tx/f2ca0e8dad4f043906ed594c5e415281385223871c8412d2d39b77fe49fd84f4) |
| The clerk pays the supplier | Paid 100 TESTUSD | [`cdd76882`](https://stellar.expert/explorer/testnet/tx/cdd76882c7c6f7df5568b3a911a38b5420607da90ee01a806bbc94a2cecc6c9a) |
| "We have a new wallet", says an email | Refused: UnknownRecipient | [`b7a02698`](https://stellar.expert/explorer/testnet/tx/b7a0269814435b2bb3fdb71ce194562b71523186c1d3ad80f6314807d3644956) |
| The thief proves an address for acrne-4a2d.test | Proven | [`d7abda88`](https://stellar.expert/explorer/testnet/tx/d7abda884db98c31f1d255169c699ebb38fe82f54bc445303176bf88f59230a7) |
| It is a real proof, for a domain nobody approved | Refused: UnknownRecipient | [`6138762e`](https://stellar.expert/explorer/testnet/tx/6138762e6bdcfb3850121d2e372ae22681a13de8ac06a2c1c0d82081d92538ee) |
| The supplier really changes wallets. A watcher sees it | Proven | [`47298751`](https://stellar.expert/explorer/testnet/tx/472987516679b8f127637a7fdfbde4f3ca0a48b82a8dfe85069bbe89672723fd) |
| It tells the account about the new address | Linked | [`d2bdd7e9`](https://stellar.expert/explorer/testnet/tx/d2bdd7e9bef5fb873f58bdc8ed8dc996cc45a6b476b07298dd0ae3d68e2bd565) |
| The old address stops at once | Refused: AddressChanged | [`45c4dfa7`](https://stellar.expert/explorer/testnet/tx/45c4dfa7a33cd64c16f2447268e06afa3a15a40471f8c2c82e9dadc92eba3c33) |
| The new address has to wait | Refused: TooEarly | [`b77262c0`](https://stellar.expert/explorer/testnet/tx/b77262c04655996d48a8a69f78250f12b7cb5f8822745c293dfcdde7a662e430) |
| The clerk pays the new address | Paid 100 TESTUSD | [`5be75b37`](https://stellar.expert/explorer/testnet/tx/5be75b378bef462a6f925c0181dfca65fa24380265fba572b10594a352232a67) |
| The supplier stops all payments | Proven | [`c65105e6`](https://stellar.expert/explorer/testnet/tx/c65105e6a38aa8f22bfcaacaa314521743822393fe26642442c5128b757f99bb) |
| Nothing can be paid until a new address is proven | Refused: NoCurrentAddress | [`3d3de3e5`](https://stellar.expert/explorer/testnet/tx/3d3de3e58bda9fc27fa9f696219538ee1d5ef11848853c89b155ad86551d0b28) |
| A thief gets into the supplier's DNS and publishes an address | Proven | [`cc03450c`](https://stellar.expert/explorer/testnet/tx/cc03450c81b2d3428a515f9f9892b9eb1a5963e262dade7de0a1b7f077b2d0de) |
| It tells the account about the new address | Linked | [`9ab4329b`](https://stellar.expert/explorer/testnet/tx/9ab4329b22a86ba32999d9b82fcbaba79488795ee9fc91a523f5ec2d82c48976) |
| The admin saw the warning and stops the domain | Removed | [`4349acba`](https://stellar.expert/explorer/testnet/tx/4349acbae0804508641bae718038225c5e4814eb7259f01be1dd4132c49b3c8a) |
| The thief gets nothing, now or after the wait | Refused: DomainNotApproved | [`73b8f6bb`](https://stellar.expert/explorer/testnet/tx/73b8f6bb8c4bbc96b4d9eb0d392596643ecbd3013d38f9c35fefb5e66e0f6d63) |

Other transactions:

| What happened | Transaction |
|---|---|
| `clabs-ether.online` proven from the DNS root key | [`2d37b425`](https://stellar.expert/explorer/testnet/tx/2d37b4251615c9ab083aa6dcbbbbed26abc538f2c0612560614655fc58f29630) |
| A company approves it | [`221d3927`](https://stellar.expert/explorer/testnet/tx/221d392747c643ad4d060834a3204f42e9257703b2473a40fec0de25de465ad1) |
| The company's account is told its address | [`8dbadf09`](https://stellar.expert/explorer/testnet/tx/8dbadf09391253d21992b8b7d39b5f252ce34f9eb09789fe782362ac83b21ad3) |
| A clerk pays it 25 XLM, with the real Varial extension | [`abc98fb0`](https://stellar.expert/explorer/testnet/tx/abc98fb0dde29a9b077b4cd816ff3993df837f75472115c48902265f278f635e) |
| A clerk of a company with the one-day wait pays it 20 XLM, a day after the approval | [`f54d8fc2`](https://stellar.expert/explorer/testnet/tx/f54d8fc2178634bdfb104a31fe2610169c457ef289a9375f0307b9681ac9ed05) |
| Two admins, two Varial wallets, approve it together | [`9d3c4f0f`](https://stellar.expert/explorer/testnet/tx/9d3c4f0fbe1ae59d65aa1f98452f3563581360b763215722c9f616529a4b7e0b) |
| They change the daily limit | [`92f5f372`](https://stellar.expert/explorer/testnet/tx/92f5f37230c4a0ee79f57d3d05ecc2efb5273d1c1df60c32cd296771e8cf48b8) |
| Live `ietf.org` keys checked from the DNS root. `.org` signs with RSA-1024 | [`7c279910`](https://stellar.expert/explorer/testnet/tx/7c279910dd23f3ea539742d05675d6deba4c197a6599fe5c4fa7e732618a586d) |
| Live `nic.ar` keys checked. `.ar` signs with RSA-4096 | [`3a704aba`](https://stellar.expert/explorer/testnet/tx/3a704aba08f74eca015ddc6144669f4dab812e01e18005cf3f6a8ef2272e4390) |
| Live `nic.pg` keys checked. `.pg` signs with Ed25519 | [`1a4daed4`](https://stellar.expert/explorer/testnet/tx/1a4daed472ac9828a8a11f6d1703b14a83dd32dce01cca0fefa29614928ab04f) |
| Live `cloudflare.com` keys checked | [`d412b2c4`](https://stellar.expert/explorer/testnet/tx/d412b2c4d68d4e00c5faee47e77e894f6c74de6ff431e2cd2d1529ba91c3aac9) |
| Test domain `acme.test` proven | [`968721d9`](https://stellar.expert/explorer/testnet/tx/968721d9c57f57b6c59816fb2774cd3b041eb72fe9a3bbbe3bd9c7cae13f63f5) |
| Payment to a supplier's smart wallet, a `C...` address | [`9a34b65a`](https://stellar.expert/explorer/testnet/tx/9a34b65ad6d1fe37ae6d5800176e37eb13049f6534a0269339f12b39496c52d3) |
| The example contract pays a grant to `acme.test` | [`1641639d`](https://stellar.expert/explorer/testnet/tx/1641639d459c59b731c38c793a47a973faba73cbd94bc376afbd9574f40fbbd9) |

### On the contracts before these

The registry was deployed again on 29 December 2026, so that it accepts more kinds of keys. The policies came along, because each is tied to one registry. Their code did not change. The [first registry](https://stellar.expert/explorer/testnet/contract/CCA2HKOQU4JNJCBNWUHVCXTYOCKGLKDE3MCNEMYBDESF66UNYZIS2PP4) and its [one-day policy](https://stellar.expert/explorer/testnet/contract/CBE5CYIEN444CLJU6PSUPXMEVUWSFTCUTIRXGZDXPCSNOHJIDLLDGFJH) are still on testnet, but the app no longer uses them. These steps ran there, the same day:

| What happened | Transaction |
|---|---|
| The first payment to `clabs-ether.online`, 25 XLM | [`8aff756f`](https://stellar.expert/explorer/testnet/tx/8aff756fb6da5a331c3a3259f60dd70db401492f39fe6d9aa38b9230bef7fd55) |
| The domain changes its address. The watcher sees it | [`cd007f0d`](https://stellar.expert/explorer/testnet/tx/cd007f0d8cca94d4a24b90600fb48a2e6ebac11f7a3433ddeae890a9d11922e0) |
| A clerk pays the new address 20 of Circle's test USDC | [`deef5a34`](https://stellar.expert/explorer/testnet/tx/deef5a34228019dafc45975460548825957552a01ad1e2a953bf40bdc741bd04) |
| The domain changes its address again. The watcher sees it | [`626accea`](https://stellar.expert/explorer/testnet/tx/626accea3aac055b3138277e729c6179fb5bc2e51867353eb5ec1018c7e3efa8) |
| An admin sees the warning and stops the domain, with the real extension | [`9e46f83b`](https://stellar.expert/explorer/testnet/tx/9e46f83b538f4c8553509e305849204e0c453ee2d6078aff4d6db3968ad2cda1) |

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

- `crates/dnssec`: `no_std` Rust library that checks a DNSSEC chain from the root key to a domain's payment record. It has no dependencies; the caller supplies SHA-256, P-256 and Ed25519.
- `contracts/registry`: checks a proof and stores the domain's address.
- `contracts/payee-policy`: a policy for OpenZeppelin smart accounts that allows only transfers to proven addresses of approved domains.
- `contracts/account`: the company's account, an OpenZeppelin smart account.
- `contracts/spending-limit`: OpenZeppelin's spending limit policy as a contract of its own.
- `contracts/probe`: runs the same verifier on the keys of real domains. It stores nothing.
- `contracts/common`: connects the library to Stellar's built-in SHA-256, P-256 and Ed25519.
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
- Real chains for 57 signed domains, recorded from DNS, are checked by this library and by a second verifier built on [hickory-proto](https://crates.io/crates/hickory-proto). Both accept all of them. They include RSA keys from 1024 to 4096 bits, P-256 and Ed25519.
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
- **If the registry stops accepting proofs, money in the accounts is stuck** after at most seven days. The registry trusts one root key, KSK-2024, and cannot learn another. ICANN [plans](https://itp.cdn.icann.org/en/files/domain-name-system-dns-engineering/proposal-for-root-zone-ksk-algorithm-rollover-03-02-2026-en.pdf) to replace it with a P-256 key, and [expects to be ready](https://itp.cdn.icann.org/en/files/domain-name-system-dns-engineering/summary-report-proposed-root-ksk-algorithm-rollover-04-05-2026-en.pdf) to start in the second quarter of 2027. The plan is not final. Its first step, a 1536-bit key for signing the root's records, is something this registry accepts. Once the old root key is retired, it would refuse every real domain.
- The app reads suppliers and payments from the public node's last seven days. Older ones are on Stellar's explorers. A domain approved earlier can still be paid.
- With several admins, every admin has to sign every admin action. The first one signs and sends the others a link, which works for about a day. There is no "two of three", so one lost key blocks them all.
- Changing the daily limit takes two actions: the new limit is added, then the old one is removed. Today's spending starts again from zero under the new limit.
- The waiting period cannot be changed after the account is opened.
- The app works with Varial only, so signing needs a computer.
- The DNS root and the operators of top-level domains are trusted.
- Only domains directly below a top-level domain (`acme.com`, not `acme.co.uk`).
- A few top-level domains use keys that this registry does not know. On 29 December 2026, 1,351 of 1,435 were signed, and 1,317 of those with keys it accepts: RSA with SHA-256 and 1024 to 4096 bits (algorithm 8), P-256 (13) and Ed25519 (15). Most of the others use RSA with SHA-512, such as `.swiss` and `.cat`.
- **Many top-level domains, `.org` among them, still sign with RSA-1024.** That is shorter than the 2048 bits asked for today, and someone who could break such a key could forge a proof for any domain below it. The registry accepts these keys because those domains have no other. The waiting period and the warning apply to a forged address too.

## Before mainnet

1. Add a way to follow new root keys that needs no trusted admin. Until then no account should hold real money.
2. Give accounts a way to move to a newer registry, with a long wait that every admin can see.
3. An independent audit of the verifier, the policy and the account.
4. A trial with one company and a few of its suppliers. Nobody outside the project has used this yet.

## Credits and related work

- [ENS](https://docs.ens.domains/registry/dns) has long checked DNSSEC inside Ethereum contracts. No ENS code is used here, only some of its test data.
- [Loaf](https://github.com/subheeksh5599/loaf), started in the same week, also checks DNSSEC inside a Stellar contract. It is for customers who pay a website. Pay a Domain is for a company that has to control its own employees: the account itself refuses any payment that is not to an approved, proven domain. No Loaf code is used here.
- The account, its rules and the spending limit come from [OpenZeppelin's Stellar contracts](https://github.com/OpenZeppelin/stellar-contracts).
- [PayeeCheck](https://github.com/payeecheck/payeecheck) keeps a directory of verified domains and gives advice. Here there is no directory, and the account enforces the answer.
- DNS has had its own [`WALLET` record type](https://www.iana.org/assignments/dns-parameters/dns-parameters.xhtml), number 262, since 2024, and [TYPE/262](https://github.com/Type262/262) uses it to send funds to domains on other chains. We read a TXT record because any DNS provider can add one. Reading `WALLET` too would need a new registry.
- Other test data comes from the RFCs and IANA. See [crates/dnssec/fixtures/README.md](crates/dnssec/fixtures/README.md).

[MIT licence](LICENSE).
