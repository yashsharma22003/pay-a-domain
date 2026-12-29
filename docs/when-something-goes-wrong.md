# When something goes wrong

A plan for a company that uses the account. Decide on day one who gets the watcher's warnings and who may act on them.

## Before it happens

1. Run the watcher with your account and a webhook, on a computer that stays on: `make watch DOMAINS="acme.com" ACCOUNT=C... WEBHOOK=https://...`. Look once a day that it still runs, because a stopped watcher warns nobody.
2. Name two people who read the channel it posts to. At least one is an admin.
3. Write down a phone number for each supplier. Take it from the contract, not from an email.
4. Approve a domain of your own, so that the money can leave if an admin key is lost.
5. Choose the one-day waiting period. With 60 seconds nobody can react.

## What to do

| What you see | Who acts | What to do | How fast |
|---|---|---|---|
| "Has an address that is new to the account", and the supplier did not announce it | Any admin | Press "Stop paying" on the company's page first. Then call the supplier on the number you wrote down | Before the waiting period ends |
| The same warning, and the supplier confirms it by phone | Nobody | Nothing. The new address can be paid after the wait | |
| A payment that nobody recognises | Admins | Remove that clerk on the company's page. The clerk's key can pay approved suppliers only, up to the daily limit | At once |
| A domain on the page that no admin approved | Admins | An admin key is stolen. Stop that domain, then replace the key ([how](spec.md#13-lost-keys-and-money-that-gets-stuck)) | Before the waiting period ends |
| An admin key is lost | Clerks | Pay the balance to your own approved domain, within the daily limit, and open a new account | While its proof is valid |
| A supplier says its wallet is stolen | Supplier, then anyone | The supplier publishes `addr=none`. The watcher submits it. An admin can stop the domain meanwhile | At once |
| Proofs stop working for every domain | Clerks | Pay the balance to your own domain while its last proof is valid | Within seven days |

With several admins, stopping a domain needs all of them, so agree on how to reach each other.

## Afterwards

Every approval, removal, change of signer and payment is an event on the ledger, with its time and transaction. Copy the ones you need within seven days, because public nodes forget them after that. Explorers keep them longer.

## Which parts have been tried

The first row was run on 29 December 2026 on testnet. `clabs-ether.online` changed its address, the watcher and the open company page warned, and an admin [stopped the domain](https://stellar.expert/explorer/testnet/tx/9e46f83b538f4c8553509e305849204e0c453ee2d6078aff4d6db3968ad2cda1) with a day left to wait. The other rows have tests, named in [sections 7](spec.md#7-attacks) and [13](spec.md#13-lost-keys-and-money-that-gets-stuck) of the spec. No company has used this plan yet.
