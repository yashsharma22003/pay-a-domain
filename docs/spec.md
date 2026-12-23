# Spec: Pay a Domain

Draft 7, 23 Dec 2026. For Stellar Hacks: Full Orbit. Everything here is built, except that no real domain has been proven yet.

## 1. What we are building

**Pay `acme.com`, not `GB7X…`.** A Stellar contract finds the address that the domain published and checks it. A company's account then refuses to pay any address that is not published by a domain it approved.

The proof is the domain's own DNSSEC signatures, checked inside a Stellar contract from the DNS root key down. Nobody runs an oracle, a directory or a vouching service.

**User:** a finance team paying suppliers in USDC. **Attack stopped:** "we changed our wallet, please use this one", sent from a hacked or lookalike email.

**Pitch line:** "Pay a domain, not an address."

**Why not a list of approved addresses?** A list fails when it has to be updated, because the employee updating it relies on the same email the attacker wrote. Here the address changes only when the supplier's own DNS changes. The demo must show this case.

## 2. How a payment works

1. Acme adds one DNS record: `_stellar-pay.acme.com TXT "v=sp1; net=testnet; addr=G..."`. Its DNS provider signs it.
2. The company's admins approve the domain `acme.com` once.
3. The payment clerk enters `acme.com` and an amount.
4. The app fetches the signature chain and submits it to the Registry contract, which checks it and stores the address. Anyone may submit a proof, because a proof is either valid or not.
5. The clerk signs a normal USDC transfer. The account's policy checks the recipient against the Registry and allows or refuses it.

Steps 4 and 5 are separate transactions. The app hides this.

## 3. Components

| Part | What it is | Built with |
|---|---|---|
| `dnssec` | Pure Rust `no_std` library: record parser, chain rules, RSA. No storage | Rust, tested natively and as Wasm |
| `registry` | Contract: checks proofs, stores domain to address | Soroban SDK 30 |
| `payee-policy` | Contract: policy for OpenZeppelin smart accounts | `stellar-accounts` 0.8.0, which requires SDK 28 |
| `spending-limit` | OpenZeppelin's spending limit policy, unchanged | same |
| `account` | OpenZeppelin smart account that sets up its own rules and guards them | same |
| `prover` | TypeScript library and CLI: fetches the chain, puts it in signing order | Node 22 |
| `client` | TypeScript library: opens an account, submits proofs, pays. Shared by the next two | JS SDK 17 |
| `demo` | Scripts: allowed and refused payments on testnet, and the watcher (section 12) | Node 22 |
| `web` | Two pages: pay a domain, then the fake wallet-change attack; and check whether any real domain could be paid (section 12) | React, Varial's SDK. Test domains are signed in the browser by `testchain`, compiled to Wasm |
| `examples/grant-payout` | Example contract that pays domains, with a guide in `docs/integrate.md` | Soroban SDK 30 |

`registry` and `payee-policy` use different SDK versions, so they are separate crates that talk through a small client interface. Contracts built with SDK 28 run on Protocol 30, as the testnet deployment shows.

## 4. The proof

For a `.com` domain, six signed record sets in this order:

| # | Record set | Signed by | Algorithm |
|---|---|---|---|
| 1 | Root keys (DNSKEY) | Root key, matched to the stored anchor | RSA-2048 |
| 2 | `com` DS | Root zone key | RSA-2048 |
| 3 | `com` keys | `com` key, matched to 2 | P-256 |
| 4 | `acme.com` DS | `com` zone key | P-256 |
| 5 | `acme.com` keys | `acme.com` key, matched to 4 | P-256 |
| 6 | `_stellar-pay.acme.com` TXT | `acme.com` zone key | P-256 |

**Supported in version 1:** algorithm 13 (P-256) and algorithm 8 (RSA) with 2048-bit keys and exponent 65537; SHA-256 DS digests. Anything else returns a clear error. Some zones still use smaller RSA keys and will not work.

**Root anchor:** KSK-2024, key tag 38696, SHA-256 digest `683D2D0ACB8C9B712A1948B27F741219298D0A450D612C483AF444A4C0FB2B16`. It matches IANA's published `root-anchors.xml`, which is in the test fixtures.

## 5. Rules the verifier must enforce

Each rule gets at least one test that breaks it.

**Chain**
1. Every step is checked only against keys proven by the step before.
2. The signer name must equal the zone that owns the key. A DS for a zone must come from its parent.
3. Match the key tag, algorithm, protocol value 3 and zone flag. Reject keys marked revoked.
4. Step order and record types are fixed. The last must be a TXT at exactly `_stellar-pay.<zone>`.

**Parsing**
5. Every length is checked before reading. No leftover bytes.
6. All records in a set share one name, type and class.
7. Names must already be lowercase. Reject compression pointers, wildcards (label count mismatch) and CNAMEs.
8. Exactly one payment string per network. Unknown fields are an error. `addr=none` is valid and means "stop paying this domain"; it takes effect at once. The format is strict:
   - `v=sp1` comes first, then one `net` and one `addr` in either order, separated by `;` with optional spaces. A trailing `;` is an error.
   - `net` is `testnet` or `public`. `addr` is an account (`G...`) or a contract such as a smart wallet (`C...`), with a valid checksum, or `none`.
   - Each TXT record holds one string. Every record at the name must be a valid payment string, whichever network it is for; any other text there is an error.

**Signatures**
9. RSA: rebuild the whole padded block and compare all 256 bytes. Never parse the padding. This is the class of flaw that hit ENS.
10. RSA: reject a signature value that is not below the modulus.
11. P-256: Stellar's built-in check rejects "high S" signatures, which DNS servers may legitimately produce. Convert S to its low form first. **Without this, roughly half of real signatures would fail at random.**

**Time**
12. The ledger time must be inside every signature's validity window.
13. A binding expires at the earliest expiry in the chain, and never more than 7 days after it was proven. Some domains sign for years: a real test record I used was valid for about 15.
14. A newer TXT signature replaces an older one. An older one is refused, so a retired address cannot be replayed over a new one. If the signing times are equal but the address differs, refuse. `addr=none` counts as a different address. This comparison must still work after the current binding expires (section 6).

## 6. Contract interfaces

**Registry**
- `__constructor(anchors, network)`
- `prove(chain) -> Option<Binding>`: open to anyone; returns nothing for `addr=none`
- `resolve(domain) -> Option<Binding>`: returns nothing if never proven, expired or stopped
- `anchors()`, `network()`: the settings fixed at deployment

`Binding = { address, since, signed_at, expires_at }`. `since` resets only when the address changes. It must survive expiry, so re-proving the same address does not restart the waiting period.

`signed_at` and the last address, including `addr=none`, must survive expiry too. `prove` checks rule 14 against them even when `resolve` returns nothing. Otherwise a retired address whose old signature is still valid could be replayed as soon as the newer binding expires. They must also not be lost when contract storage is archived: a missing record may mean "never proven" only if it really was never proven.

A new proof of the same address can extend a binding but not shorten it. Otherwise anyone could submit a proof that is about to expire and block payments. A change of address, or `addr=none`, takes effect at once.

There is no admin and no upgrade function. In version 1 a new root key means deploying a new Registry. Automatic root key rollover (RFC 5011) is a stretch goal.

**Payee policy**, one deployment for many accounts
- `__constructor(registry, waiting_period)`: neither can be changed later, not even by an account's admins
- `approve_domain(account, domain)` / `remove_domain(account, domain)`: company admins only
- `link(account, domain) -> Payee`: open to anyone; records which approved domain an address belongs to, after checking the Registry. If two approved domains publish the same address, it stays with the one that can be paid sooner
- `payee(account, domain) -> Option<Payee>`: the address, until when it is valid, and from when it can be paid
- `enforce(...)`: called by the smart account on each payment

**`enforce` allows a payment only if all of these hold**
1. One of the rule's signers signed. OpenZeppelin's account leaves this check to the policy.
2. The call is `transfer` on the rule's token, from this account, with a positive amount. `approve`, `burn` and everything else are refused.
3. The recipient is linked to a domain that is still approved. Muxed addresses are reduced to their base address first.
4. The Registry still resolves that domain to this address, and it has not expired.
5. The waiting period is over: 48 hours suggested, 60 seconds in the demo. It runs from the later of two moments: when the Registry first saw the address, and when the account approved the domain. Without the second, a wrongly approved domain whose address was proven long ago could be paid at once.

OpenZeppelin's existing spending limit policy sits on the same rule, so a stolen clerk key cannot drain the account to a real supplier.

**Account**

The constructor creates exactly three rules. Whoever signs must name the rule they use.

| Rule | Allows | Signers | Policies |
|---|---|---|---|
| 0 | Calls to the account itself: change signers and rules | All admins | None |
| 1 | Calls to the payee policy: approve and remove domains | All admins | None |
| 2 | Calls to the token | Any one clerk | Payee policy and spending limit |

- A default rule matches any call and would bypass everything, so none is created and none can be added.
- A new rule for any other contract must carry the payee policy, and the policy cannot be taken off a rule.
- There is no general `execute` function. A call that the account makes itself needs no signature check, so `execute` would let admins skip the token's rule.
- There is no upgrade function.

## 7. Attacks

| Attack | Result |
|---|---|
| Email with a new wallet address | Refused: address is not linked to an approved domain |
| Lookalike domain with valid DNSSEC (`acme-pay.com`) | Refused: domain not approved |
| Tampered record or forged RSA signature | Refused by the Registry |
| Expired proof, or an old one replayed after a newer one was proven | Refused by the Registry |
| Skipping the app and calling the token directly | Refused by the policy |
| An approved supplier publishes another supplier's address, to hold up its payments | No effect: the address stays with the domain that can be paid sooner |
| Clerk's key stolen | Can pay only approved suppliers' proven addresses, up to the spending limit |
| Supplier's wallet stolen | Supplier publishes `addr=none`; payments stop once that record is proven |
| Supplier's DNS account hacked | **Delayed, not stopped.** The waiting period gives time to notice |
| Old address proven after the supplier changed it, before anyone submits the new record | **Not stopped** while the old signature is valid, which can be years. The Registry cannot see DNS, so it does not know a newer record exists. Submitting the new record closes the gap, and anyone may do it. The watcher does so within minutes, for as long as someone runs it |
| Admin keys stolen | **Delayed, not stopped.** A thief must first approve a domain of their own, which starts the waiting period. They can also raise the spending limit and lock the real admins out |
| DNS root or `.com` operator dishonest | **Not stopped.** This is the trust we accept |

The last four go in the README as stated limits.

## 8. What I have already checked

| Check | Result |
|---|---|
| RSA-2048 in contract code | 23.9M CPU instructions, 5.5 KB contract, tampered signature refused |
| Same code on **real DNS data** | Three real signed record sets from 2019 verified: root keys, `xyz` DS, `xyz` keys. They come from ENS's public test file |
| P-256, built in | 3.3M instructions |
| One full proof in the release `registry`, parsing and storage included | 58M of the 400M instructions allowed, on testnet with the test chain |
| Real chains on testnet | `probe` accepted the live chains of `cloudflare.com` and `nic.online` on 23 Dec 2026 |
| High-S signatures | Refused by Stellar's host code, confirmed in source |
| Company account on testnet | Two allowed payments and five refused ones, each a real transaction (listed in the README) |
| Ways around the policy | Tests try each one against the built contracts: default rules, rules without the policy, removing the policy, other rule numbers, missing signatures, other token calls |
| Agreement with a standard library | 51 real domains: the same 34 accepted by our verifier and by one built on `hickory-proto`; the other 17 use a top-level domain with an RSA key under 2048 bits, which we refuse |
| Random damage | 60,000 damaged chains with valid signatures: everything we accepted meant the same to the second verifier |

**Not checked yet:** a `_stellar-pay` record on a real domain.

## 9. Milestones

| Day (IST) | Build | Done when |
|---|---|---|
| **1. Wed 23 Dec** | `dnssec`: parser, RSA, chain rules. `prover` fetching live chains | A live `.com` chain verifies in a local test. The 2019 ENS chain is used for parsing and signature tests |
| **2. Thu 24 Dec** | `registry` with time and replay rules | **Go or no-go**, no domain needed. (a) The release `registry` accepts a full `_stellar-pay` test chain on testnet, under 200M instructions. (b) A live chain from the real root key to an existing signed domain passes in a separate probe contract on testnet |
| **3. Fri 25 Dec** | Attack tests, fuzzing, comparison with a standard DNSSEC library | Every rule in section 5 has a failing-input test |
| **4. Sat 26 Dec** | `payee-policy` and `account` | Testnet hashes for one allowed payment and four refused ones |
| **5. Sun 27 Dec** | `web`: one screen. Daily job that re-proves the demo domain, run against the test chain first | Full flow in a browser |
| **6. Mon 28 Dec** | Real domain proven (section 10), one-command demo, README, claims check, submit | A clean clone runs, and the entry is on DoraHacks |
| **7. Tue 29 Dec** | Buffer | Fixes only. Last change by 20:00 IST; entries close 30 Dec, 01:30 IST |

**If day 2 fails:** switch to a simpler design, where the payee's domain signs the name check itself. Days 4 to 6 stay the same.

**Cut first if late, in this order:** attack page polish, muxed address support, demo video. **Never cut:** section 5 tests, the one-command demo.

**Stretch only:** automatic root key rollover, more RSA key sizes, caching the `.com` step.

## 10. Building before we own a domain

Everything except the last proof is built and tested without a domain. Adding the domain later changes configuration, not code.

**Two deployments of the same Wasm**

| | Demo registry | Real registry |
|---|---|---|
| Root anchor, set once in the constructor | Our own test root | IANA's KSK-2024 |
| Domain | `acme.test` and a lookalike | The domain we buy |
| Code | Release build | The same release build, same Wasm hash |

- The anchor is set in the constructor and no function can change it, so a test root cannot be switched on in the real registry. `anchors()` returns it, so anyone can check which root a registry trusts.
- The release build has no test feature, no alternative record name and no bypass. `scripts/deploy-testnet.sh` creates both registries from the same Wasm.
- Each `payee-policy` is tied to one registry when it is deployed. There is one for each registry, also from the same Wasm.
- The web app labels the demo registry "test root" wherever it shows a proof.

**What stands in for the domain**

| Need | Substitute | What it proves |
|---|---|---|
| Full payment flow, wallet change, replay, `addr=none` | `testchain`: a tool that signs a complete six-step chain with test keys, using the same algorithms as `.com` (RSA-2048 root, P-256 below) and record sets of realistic size | Our rules, the policy and the real cost of `prove` |
| Real DNS data | Recorded live chains for existing signed domains, in local tests: the real root key down to the domain's keys and one of its own TXT records | Our parser and signature checks agree with real DNS servers |
| Real chain on testnet | `probe`: a small separate contract that checks the first five steps of a live chain, from the IANA key to the domain's own keys. It cannot check a payment record, stores nothing, and is never called by `registry` or `payee-policy` | Real data fits the network limits |

A chain for `probe` must be fetched just before it is sent, because some signatures last only a day or two.

These do not prove that a `_stellar-pay` record on a real domain passes end to end. Only the real domain does, and the README must not claim it before then.

**When the domain arrives**
1. Turn on DNSSEC and add the `_stellar-pay` TXT record.
2. Use the `payee-policy` tied to the real registry. It is already deployed; the demo policy keeps using the demo registry.
3. Run `make demo-live DOMAIN=...`. It fetches the chain, proves it on the real registry and pays the domain.
4. Put the domain and the transaction hash in the README, and point the scheduled job at the domain.

## 11. Making it easy to judge

- `make demo` runs with no wallet and no domain: it creates its own accounts on testnet, pays a test domain, shows the attacks failing, and prints every transaction hash.
- `make demo-live DOMAIN=...` proves and pays any supported domain that has the record.
- Recorded proofs expire, so the README must say which parts are recorded and which are live. Cloudflare's own documentation example shows a signature valid for only two days, so a scheduled job looks every six hours through the judging period and proves the demo domain again when needed. Anyone may submit proofs, so it needs only a throwaway testnet key.
- README credits ENS (same technique on Ethereum), PayeeCheck and OpenZeppelin. We claim "first DNSSEC verifier we could find on Stellar", nothing stronger.
- README says the code is unaudited and testnet only.

## 12. Added after the first six milestones

None of these changes a deployed contract.

**Watcher.** The registry cannot see DNS, so after a supplier changes its record someone has to submit the new one. `make watch DOMAINS="..." [ACCOUNT=C...]` does that.
- Every two minutes it reads each domain's signed chain and what the registry holds. It submits a proof if the address differs, if the domain published `addr=none`, if there is no valid proof, or if the proof ends within 12 hours and the new one lasts at least an hour longer.
- With `ACCOUNT`, it also calls `link` for each new address.
- It has no special rights and nobody has to trust it. If it stops, we are back to someone submitting proofs by hand.
- A domain that cannot be read does not hold up the others.
- The delay is one round plus the time that DNS resolvers keep the old record, often five minutes.
- **It cannot act on a deleted record.** A missing record is not something the registry accepts a proof of, so the old address stays payable while its old signature is valid. A supplier that wants to stop has to publish `addr=none`.

**Check page.** `#/check/<domain>` in the app says whether any real domain could be paid.
- The browser fetches the domain's signatures, and the `probe` contract on testnet checks the first five steps in a simulated call. If there is a payment record, the real registry checks all six the same way. No transaction is sent, so no wallet is needed.
- The answers are: ready, record missing, record wrong, DNS not signed, key not supported, signatures broken. Each says what to do next, with the exact record to add.

**Example contract.** `examples/grant-payout` stores grants by domain and calls `resolve` when it pays. It copies the registry's interface instead of depending on this repository, because that is what an outside project would do.

## Sources

[RFC 4034](https://www.rfc-editor.org/rfc/rfc4034) and [RFC 4035](https://www.rfc-editor.org/rfc/rfc4035) (DNSSEC), [RFC 5011](https://www.rfc-editor.org/rfc/rfc5011) (root key rollover), [ENS verifier code](https://github.com/ensdomains/ens-contracts/tree/staging/contracts/dnssec-oracle), [ENS fix proposal](https://docs.ens.domains/dao/proposals/6.35), [Verisign's plan to move .com to P-256](https://blog.apnic.net/2023/09/19/verisign-to-update-dnssec-algorithm/), [IANA root key practice statement](https://www.iana.org/dnssec/procedures/ksk-operator/ksk-dps-20261007.html), [Cloudflare DNSSEC troubleshooting](https://developers.cloudflare.com/dns/dnssec/troubleshooting/)
