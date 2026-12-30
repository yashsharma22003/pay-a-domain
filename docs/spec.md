# Spec: Pay a Domain

Draft 9, 29 Dec 2026. For Stellar Hacks: Full Orbit. Everything here is built. `clabs-ether.online`, our own domain, was proven and paid on testnet on 29 December 2026.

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

Steps 4 and 5 are separate transactions, so the clerk may sign up to three times for a first payment: the proof, the link to the account, and the payment.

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
| `web` | A page for each role: supplier, admin, clerk and reviewer, and a check of any domain (section 12). [journeys.md](journeys.md) has the steps | React, Varial's SDK |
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

**Supported keys:** RSA with SHA-256 (algorithm 8), exponent 65537 and 1024, 1280, 1536, 2048, 2560, 3072 or 4096 bits; P-256 (algorithm 13); Ed25519 (algorithm 15). DS digests must be SHA-256. Anything else returns a clear error. On 29 December 2026 this covered 1,317 of the 1,351 signed top-level domains.

RSA-1024 is weak by today's standards, but `.org` and many other top-level domains sign with it. Refusing it would only mean that their domains cannot be paid. See section 7.

**Root anchor:** KSK-2024, key tag 38696, SHA-256 digest `683D2D0ACB8C9B712A1948B27F741219298D0A450D612C483AF444A4C0FB2B16`. It matches IANA's published `root-anchors.xml`, which is in the test fixtures.

## 5. Rules the verifier must enforce

Each rule gets at least one test that breaks it. They are listed at the end of this section.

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
9. RSA: rebuild the whole padded block and compare all of it. Never parse the padding. This is the class of flaw that hit ENS.
10. RSA: reject a signature value that is not below the modulus.
11. P-256: Stellar's built-in check rejects "high S" signatures, which DNS servers may legitimately produce. Convert S to its low form first. **Without this, roughly half of real signatures would fail at random.** Ed25519 goes to Stellar's built-in check as it is.

**Time**
12. The ledger time must be inside every signature's validity window.
13. A binding expires at the earliest expiry in the chain, and never more than 7 days after it was proven. Some domains sign for years: a real test record I used was valid for about 15.
14. A newer TXT signature replaces an older one. An older one is refused, so a retired address cannot be replayed over a new one. If the signing times are equal but the address differs, refuse. `addr=none` counts as a different address. This comparison must still work after the current binding expires (section 6).

**Tests that break each rule**, in `crates/dnssec/src/tests` unless another place is given

| Rule | Tests |
|---|---|
| 1 | `rule_1_keys_must_be_proven_by_the_step_before`, `every_signature_is_checked`, `sha1_ds_is_not_trusted` |
| 2 | `rule_2_signer_must_be_the_owning_zone`, `rule_2_ds_must_come_from_the_parent` |
| 3 | `rule_3_key_tag_and_algorithm_must_match`, `rule_3_unusable_keys_are_refused`, `rule_3_ambiguous_key_tag_is_refused` |
| 4 | `rule_4_order_and_types_are_fixed`, `rule_4_txt_name_is_exact` |
| 5 | `every_truncation_is_refused`, `leftover_bytes_are_refused`, `lengths_inside_records_are_checked` |
| 6 | `a_set_shares_name_type_and_class` |
| 7 | `unusual_names_are_refused`, `wildcard_label_count_is_refused`, `cname_is_refused` |
| 5 to 7, at each step | `rules_5_to_7_apply_at_every_step` |
| 8 | `rule_8_one_payment_string_per_network`, `invalid_strings` |
| 9 | `malformed_padding_is_refused` |
| 10 | `signature_not_below_modulus_is_refused` |
| 11 | `high_s_is_converted`; for Ed25519, `rfc8080_signature_verifies`, `malformed_input_is_refused` |
| Key kinds | `every_supported_key_is_accepted_in_every_zone`, `other_key_sizes_are_refused`, `other_key_shapes_are_refused` |
| 9 to 11, in a chain | `rules_9_to_11_apply_in_the_chain` |
| 12 | `rule_12_every_signature_must_be_current` |
| 13 | `rule_13_binding_expires_with_the_chain_or_after_7_days`; in the registry, `binding_expires` |
| 14 | `rule_14_older_records_cannot_replace_newer_ones`; in the registry, `older_record_never_replaces_a_newer_one`, `same_signing_time_cannot_change_the_address`, `stored_record_outlives_the_binding` |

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
5. The waiting period is over: a day or more for a company, 60 seconds in the demo. On testnet there is one policy for each. It runs from the later of two moments: when the Registry first saw the address, and when the account approved the domain. Without the second, a wrongly approved domain whose address was proven long ago could be paid at once.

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

| Attack | Result | Test |
|---|---|---|
| Email with a new wallet address | Refused: address is not linked to an approved domain | `address_from_an_email_is_refused` |
| Lookalike domain with valid DNSSEC (`acme-pay.com`) | Refused: domain not approved | `lookalike_domain_is_refused` |
| Tampered record or forged RSA signature | Refused by the Registry | `any_change_without_the_keys_is_refused`, `malformed_padding_is_refused`, `bad_proofs_store_nothing` |
| Expired proof, or an old one replayed after a newer one was proven | Refused by the Registry | `binding_expires`, `older_record_never_replaces_a_newer_one`, `none_stops_payment_at_once_and_blocks_replay` |
| Skipping the app and calling the token directly, with `transfer` or anything else | Refused by the policy | `only_a_plain_transfer_is_allowed`, `a_clerk_must_sign` |
| An admin tries to send tokens around the policy | Refused by the account | `rules_that_skip_the_policy_are_refused`, `payee_policy_cannot_be_taken_off_a_rule`, `account_has_no_execute_function` |
| An approved supplier publishes another supplier's address, to hold up its payments | No effect: the address stays with the domain that can be paid sooner | `shared_address_stays_with_the_domain_paid_sooner` |
| Clerk's key stolen | Can pay only approved suppliers' proven addresses, up to the spending limit. Admins replace the key | `spending_limit_applies_to_real_suppliers_too`, `admins_replace_a_stolen_clerk_key` |
| Supplier's wallet stolen | Supplier publishes `addr=none`; payments stop once that record is proven | `supplier_can_stop_payments` |
| Supplier's DNS account hacked | **Delayed, not stopped.** The waiting period gives time to act on the warning (section 12) and remove the domain | `changed_address_can_be_stopped_during_the_wait`, and the watcher's tests in `demo/test` |
| Old address proven after the supplier changed it, before anyone submits the new record | **Not stopped** while the old signature is valid, which can be years. The Registry cannot see DNS, so it does not know a newer record exists. Submitting the new record closes the gap, and anyone may do it. The watcher does so within minutes, for as long as someone runs it | None: the contracts cannot know. `a change in DNS is submitted at once` covers the watcher |
| Admin keys stolen | **Delayed, not stopped.** A thief must first approve a domain of their own, which starts the waiting period. They can also raise the spending limit and lock the real admins out | `waiting_period_also_runs_from_the_approval` |
| A top-level domain's RSA-1024 key is broken | **Delayed, not stopped.** The thief can forge a proof for any domain below it. The new address still has to wait, and the watcher warns about it | The same as for a hacked DNS account |
| DNS root or `.com` operator dishonest | **Not stopped.** This is the trust we accept | None |

The last five are covered in [limits.md](limits.md).

## 8. What I have already checked

| Check | Result |
|---|---|
| RSA-2048 in contract code | 23.9M CPU instructions, tampered signature refused. RSA-4096 takes about four times as much |
| Same code on **real DNS data** | Three real signed record sets from 2019 verified: root keys, `xyz` DS, `xyz` keys. They come from ENS's public test file |
| P-256, built in | 3.3M instructions |
| One full proof in the release `registry`, parsing and storage included | 56M of the 400M instructions allowed (`make budget`) |
| The most expensive real chain found, `nic.ar` with two RSA-4096 signatures | 231M instructions for its first five steps, and accepted [on testnet](https://stellar.expert/explorer/testnet/tx/3a704aba08f74eca015ddc6144669f4dab812e01e18005cf3f6a8ef2272e4390) |
| Real chains on testnet | `probe` accepted the live chains of `cloudflare.com`, `ietf.org`, `nic.ar` and `nic.pg` on 29 Dec 2026 |
| High-S signatures | Refused by Stellar's host code, confirmed in source |
| Company account on testnet | Two allowed payments and six refused ones, each a real transaction (listed in the README) |
| Ways around the policy | Tests try each one against the built contracts: default rules, rules without the policy, removing the policy, other rule numbers, missing signatures, other token calls |
| Agreement with a standard library | 57 real domains, all accepted by our verifier and by one built on `hickory-proto` |
| Random damage | 60,000 damaged chains with valid signatures: everything we accepted meant the same to the second verifier |
| A real payment record | `clabs-ether.online` was proven and paid on testnet on 29 Dec 2026. Its recorded chain is a test: `real_payment_record_verifies` |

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

**Stretch only:** automatic root key rollover, more RSA key sizes (done on 29 December), caching the `.com` step.

## 10. Building before we own a domain

Everything except the last proof was built and tested without a domain. Adding `clabs-ether.online` on 29 December needed no change to the contracts.

**Two deployments of the same Wasm**

| | Demo registry | Real registry |
|---|---|---|
| Root anchor, set once in the constructor | Our own test root | IANA's KSK-2024 |
| Domain | `acme.test` and a lookalike | `clabs-ether.online` |
| Code | Release build | The same release build, same Wasm hash |

- The anchor is set in the constructor and no function can change it, so a test root cannot be switched on in the real registry. `anchors()` returns it, so anyone can check which root a registry trusts.
- The release build has no test feature, no alternative record name and no bypass. `scripts/deploy-testnet.sh` creates both registries from the same Wasm.
- Each `payee-policy` is tied to one registry when it is deployed. There is one for each registry, also from the same Wasm.
- The app uses only the real registry. Its browser test runs a separate build on the demo registry, where `testchain`, compiled to Wasm, signs the domains.

**What stands in for the domain**

| Need | Substitute | What it proves |
|---|---|---|
| Full payment flow, wallet change, replay, `addr=none` | `testchain`: a tool that signs a complete six-step chain with test keys, using the same algorithms as `.com` (RSA-2048 root, P-256 below) and record sets of realistic size | Our rules, the policy and the real cost of `prove` |
| Real DNS data | Recorded live chains for existing signed domains, in local tests: the real root key down to the domain's keys and one of its own TXT records | Our parser and signature checks agree with real DNS servers |
| Real chain on testnet | `probe`: a small separate contract that checks the first five steps of a live chain, from the IANA key to the domain's own keys. It cannot check a payment record, stores nothing, and is never called by `registry` or `payee-policy` | Real data fits the network limits |

A chain for `probe` must be fetched just before it is sent, because some signatures last only a day or two.

These did not prove that a `_stellar-pay` record on a real domain passes end to end. Only the real domain did, on 29 December.

**Steps for a real domain**
1. Turn on DNSSEC and add the `_stellar-pay` TXT record.
2. Use the `payee-policy` tied to the real registry. It is already deployed; the demo policy keeps using the demo registry.
3. Prove the domain on the supplier's page, then approve and pay it from a company account, each with its own wallet.
4. Put the domain and the transaction hash in the README, and point the scheduled job at the domain.

## 11. Making it easy to judge

- `make demo` is a scripted run with no wallet and no real domain: it creates its own accounts on testnet, pays a test domain, shows the attacks failing, and prints every transaction hash.
- Recorded proofs expire, so the README must say which parts are recorded and which are live. Cloudflare's own documentation example shows a signature valid for only two days, so a scheduled job looks several times a day through the judging period and proves the demo domain again when needed. Anyone may submit proofs, so it needs only a throwaway testnet key.
- README credits ENS (same technique on Ethereum), Loaf (same technique on Stellar, for customers who pay a website), PayeeCheck and OpenZeppelin. We do not claim to be the first DNSSEC verifier on Stellar.
- README says the code is unaudited and testnet only.

## 12. Added after the first six milestones

Only the first one changes a contract.

**More kinds of keys.** The first registry took only RSA-2048 and P-256. That left out `.org`, `.io` and `.de`, two thirds of the signed top-level domains in all. A registry cannot be changed, so on 29 December 2026 a new one was deployed, with a new probe and new payee policies. The policies' code is the same. A company opened on the earlier registry stays with it.

**Trying the account without a wallet.** On a company's page, anyone can enter an address and ask whether the account would pay it. The app has the network run the transfer as if a clerk of the company had asked, including the account's own check of its policy. The network needs no signature for such a preview, and nothing is sent. A real payment by a clerk goes through the same preview first.

**Address-change warning.** A real wallet change and a break-in at the supplier's DNS look the same to the contracts. Only a person can tell them apart, by calling the supplier, so someone has to be told while the waiting period runs.
- The watcher warns when the address that the registry holds for a domain is not the last one it saw. It compares with the registry, not only with DNS, because a thief may have submitted the change and put the DNS back.
- A stop (`addr=none`) is not a change, but it does not make the watcher forget the address from before.
- A watcher that has just started has nothing to compare with. With `ACCOUNT`, it warns about every address that is still in its waiting period.
- Each warning names the domain, the old and the new address, and when the account can pay the new one. It is given once. With `WEBHOOK` it is also posted as `{"text": "..."}`, and tried again each round until it is accepted.
- The app shows the same, and an admin can stop the domain there. That calls `remove_domain`, which works at once and restarts the wait if the domain is approved again.
- The app finds the old address in the account's events on the ledger, so every browser shows the same. Public nodes keep events for seven days. After that it knows the old address only if the account paid it. Otherwise a change looks like a new supplier's address: the wait is shown, the old address is not.
- **It is only a warning.** If nobody reads it in time, the new address gets paid.

**Watcher.** The registry cannot see DNS, so after a supplier changes its record someone has to submit the new one. `make watch DOMAINS="..." [ACCOUNT=C...]` does that.
- Every two minutes it reads each domain's signed chain and what the registry holds. It submits a proof if the address differs, if the domain published `addr=none`, if there is no valid proof, or if the proof ends within 18 hours and the new one lasts at least an hour longer.
- With `ACCOUNT`, it also calls `link` for each new address.
- It has no special rights and nobody has to trust it. If it stops, we are back to someone submitting proofs by hand.
- A domain that cannot be read does not hold up the others.
- The delay is one round plus the time that DNS resolvers keep the old record, often five minutes and up to an hour.
- **It cannot act on a deleted record.** A missing record is not something the registry accepts a proof of, so the old address stays payable while its old signature is valid. A supplier that wants to stop has to publish `addr=none`.

**Check page.** `#/check/<domain>` in the app says whether any real domain could be paid.
- The browser fetches the domain's signatures, and the `probe` contract on testnet checks the first five steps in a simulated call. If there is a payment record, the real registry checks all six the same way. No transaction is sent, so no wallet is needed.
- The answers are: ready, record missing, record wrong, DNS not signed, key not supported, signatures broken. Each says what to do next, with the exact record to add.

**A page for each role.** The first app let one visitor play the admin, the clerk, the supplier and the thief, with keys it made itself. Now every role brings a wallet and uses a page of its own.
- `#/company/<account>` reads the rules from the contracts and the history from events, so a link is enough for a colleague and a reviewer needs no wallet. It shows only accounts with this project's Wasm, payee policy and spending limit, because another contract could claim anything.
- A wallet that returns a transaction other than the one it was given is refused.

**Example contract.** `examples/grant-payout` stores grants by domain and calls `resolve` when it pays. It copies the registry's interface instead of depending on this repository, because that is what an outside project would do.

## 13. Lost keys, and money that gets stuck

The account has no way out for its money except a payment to a proven address of an approved domain. That is what stops thieves and dishonest admins. It also means that a company has to prepare.

| What happens | What still works | Test |
|---|---|---|
| A clerk's key is lost or stolen | Admins replace it | `admins_replace_a_stolen_clerk_key` |
| An admin's key is stolen, and the admin still has a copy | The admins replace it on rules 0 and 1. A new signer counts at once, so it signs the removal of the old one too | `admins_replace_one_of_themselves` |
| An admin's key is lost | Rules 0 and 1 need every admin, so nothing can be approved or changed any more. Clerks can still pay the domains approved before | `lost_admin_key_does_not_lock_up_the_money` |
| The registry stops accepting proofs | Payments go on until the last proofs expire, at most seven days. Then the money is stuck | `money_stays_put_when_no_proof_is_valid` |

**On day one a company should:**
1. **Approve a domain of its own.** A clerk can then always send the balance to an address that this domain publishes, within the daily limit. The address can be chosen later, when it is needed.
2. **Set up a backup key.** All admins together add a second rule for calls to the account itself, signed by one of them and a key kept offline. Those two can then replace a lost admin (`backup_key_replaces_a_lost_admin`). They can also change every signer, so the offline key needs the same care as an admin's.

**When the registry can stop accepting proofs.** The registry trusts one root key, KSK-2024, for good. ICANN's [proposal](https://itp.cdn.icann.org/en/files/domain-name-system-dns-engineering/proposal-for-root-zone-ksk-algorithm-rollover-03-02-2026-en.pdf) for its next key change, from RSA to P-256, first cuts the root's zone signing key to 1536 bits. ICANN [expects to be ready](https://itp.cdn.icann.org/en/files/domain-name-system-dns-engineering/summary-report-proposed-root-ksk-algorithm-rollover-04-05-2026-en.pdf) to start in the second quarter of 2027. The plan is not final. The registry accepts a 1536-bit key, so that step does no harm. Later in the same change the root key itself is replaced, and this registry cannot follow. Once KSK-2024 no longer signs the root's keys, step 1 of every real proof fails, whatever the top-level domain.

So the first work after the hackathon, before any real money, is a registry that follows new root keys, and a slow, visible way for an account to move to a newer registry.

## 14. Words used here

| Word | Meaning |
|---|---|
| Record | The line of text a supplier adds to its DNS, at `_stellar-pay.<domain>` |
| Record set | All records with one name and one type. DNSSEC signs them together |
| DNSSEC | The part of DNS that signs records, each level vouching for the next: root, `.com`, `acme.com` |
| DS and DNSKEY | DNS records that hold a fingerprint of a key, and the key itself |
| Root anchor | The fingerprint of the DNS root's key, given to a registry when it is deployed |
| Chain, or proof | The six signed record sets from the root's keys to a supplier's record |
| Binding | What a registry stores after checking a proof: a domain, its address and when that ends |
| Registry | The contract that checks proofs and stores bindings |
| Approve | A company's admins allow payments to a domain |
| Link | Tells a company's account about a domain's proven address. Anyone may do it |
| Waiting period | How long an account waits before it pays an address that is new to it |
| Payee policy | The contract that the account asks before each payment |
| Rule | In the account: who has to sign for one kind of call, and which policies check it |
| Watcher | A program that submits changes in DNS and warns about them |

## Sources

[RFC 4034](https://www.rfc-editor.org/rfc/rfc4034) and [RFC 4035](https://www.rfc-editor.org/rfc/rfc4035) (DNSSEC), [RFC 5011](https://www.rfc-editor.org/rfc/rfc5011) (root key rollover), [ENS verifier code](https://github.com/ensdomains/ens-contracts/tree/staging/contracts/dnssec-oracle), [ENS fix proposal](https://docs.ens.domains/dao/proposals/6.35), [Verisign's plan to move .com to P-256](https://blog.apnic.net/2023/09/19/verisign-to-update-dnssec-algorithm/), [IANA root key practice statement](https://www.iana.org/dnssec/procedures/ksk-operator/ksk-dps-20261007.html), [Cloudflare DNSSEC troubleshooting](https://developers.cloudflare.com/dns/dnssec/troubleshooting/)
