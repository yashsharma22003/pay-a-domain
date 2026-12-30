# Who does what

Each role has its own entry point and its own wallet. The app holds no keys. The contract decides what a wallet may do, and the pages only show or hide buttons.

`make browser-test` runs the first four journeys on testnet, in four separate browsers. It replaces the wallet extension and DNS with stand-ins. The status lines below say what has also been done without them.

Those runs used the real Varial extension, built from its public source, in two browser profiles with a wallet each. They were driven by a script from 28 to 30 December 2026. Three of the accounts they opened use the current registry: [`CD7Y67NI...5P5G`](https://stellar.expert/explorer/testnet/contract/CD7Y67NI3WCRWNQDV36LLQ2NN6YKGPIFZYHHEPKV2Z2FBU5QEDYE5P5G), [`CAAEM2A2...KETN`](https://stellar.expert/explorer/testnet/contract/CAAEM2A23WR5FHNFCP7TNWO7GAUJW67Y5GUMPNLWOBGY7Z5SVZCNKETN) and [`CB2HFM5G...WDMJ`](https://stellar.expert/explorer/testnet/contract/CB2HFM5GMOPAQSQ7NTIWSBR2DFVODU7O4GHJC2LJD6ZJFDD5HAD6WDMJ). Six use [the one before](../README.md#on-the-contracts-before-these): [`CDKGP2J3...XAV5`](https://stellar.expert/explorer/testnet/contract/CDKGP2J3FO3IUYAJHMP4JJBPW4DLFQZINJBE74JGPCPFFUEVXICYXAV5), [`CAMINKV2...SX5X`](https://stellar.expert/explorer/testnet/contract/CAMINKV2IJRCI2EOYFZQBBJFNFUCVMFR4AFHZVJPB7U2WZIVDNGRSX5X), [`CBPON4QD...A5KA`](https://stellar.expert/explorer/testnet/contract/CBPON4QDLE545IF25Q3BKTNG67GZFXVAMKRS77W4AWAUX7BJKZSDA5KA), [`CBGLHZET...QEJP`](https://stellar.expert/explorer/testnet/contract/CBGLHZETAMZJZ77CCTUTNH2EKQKPLQRGBUJB5GZCT4JVYJLPRLKHQEJP), [`CBKADNN7...GULS`](https://stellar.expert/explorer/testnet/contract/CBKADNN7J6OI2UZZ6MGARXXZQ5OL2JQNAUWLFE2YD2X6I4YJEUM6GULS) and [`CAKZTOLC...GQX3`](https://stellar.expert/explorer/testnet/contract/CAKZTOLCB43LZS3IO76KVKSCZZW2XZ4T5VAXAVKHETHBRKZTOYSVGQX3).

## Supplier

- **Starts at:** `#/get-paid`
- **Brings:** a domain with DNSSEC, and a Stellar wallet
- **Role enforced by:** DNS. Only the domain's owner can publish a signed record.

1. Enters the domain. A contract on testnet checks its live signatures, and the page says what is missing.
2. Connects a wallet. A new one gets test XLM and permission to hold USDC.
3. Copies the record and adds it at the DNS provider.
4. Checks again, then puts the proof on Stellar with one signature.
5. Tells customers "please pay us at example.com".

**Later:** a new wallet means a new record and a new proof. `addr=none` stops all payments. A proof lasts seven days at most, so it has to be renewed: here, by any customer, or by the watcher.

**When it goes wrong:** unsigned domain, unsupported key, mistake in the record, no answer from DNS, and a declined signature each have their own message.

**Status:** steps 1 to 4 run with the real Varial extension and a real domain. The owner of `clabs-ether.online` added the record at GoDaddy, and a second wallet put the proof on Stellar with the real extension.

## Admin

- **Starts at:** `#/open`, then the company's own link
- **Brings:** a wallet
- **Role enforced by:** the account contract

1. Names the clerks, the currency, the daily limit, the waiting period and any other admins, and signs once to open the account.
2. Adds money from the wallet.
3. Approves a supplier's domain. A name close to an approved one gets a warning.
4. Sends the company's link to the clerk.

**With several admins:** each action needs all of them. The first one signs in the app and gets a link. Each of the others opens it in their own browser, reads what it does and signs with their own wallet. The last signature sends it. A link works for about a day.

**Later:** adds and removes clerks, and changes the daily limit. When a supplier's address changes, the page shows the old and the new one, the time left, and a button to stop the domain.

**When it goes wrong:** a lost admin key cannot be replaced, and with several admins one lost key blocks the others. The page tells each admin to keep a backup. A link that is too old, or already used, says so.

**Status:** steps 1 to 3 run with the real Varial extension, with one admin in XLM and with two admins in Circle's test USDC. Two admins, each with their own Varial wallet, approved a domain and changed the daily limit on 29 December 2026. The next day an admin, on an account with the one-day waiting period, saw the warning about a changed address of `clabs-ether.online` and stopped the domain ([transaction](https://stellar.expert/explorer/testnet/tx/f8d759b155e129fc8d52b799e51f106dc56f8044dd80daa880cfa9b1a3634d0d)).

## Clerk

- **Starts at:** the link from the admin, `#/company/C...`
- **Brings:** a wallet that the admin has named
- **Role enforced by:** the account contract

1. Enters the supplier's domain. The page says whether it can be paid, or what is missing and who can fix it.
2. Enters the amount and signs. The account checks the address again and pays or refuses.

**When it goes wrong:** an address from an email is refused. So is an amount over the daily limit. The same amount to the same domain within a day brings up a question first.

**Status:** a refusal has run with the real Varial extension. The account refused in a preview, so no transaction was sent. With the real extension a clerk paid `clabs-ether.online` 20 of Circle's test USDC ([transaction](https://stellar.expert/explorer/testnet/tx/252fa48afd2f2bcd0bcc9363ba3656b4f1d12868f2cc7d5571a9af5a4cba11e2)) and 25 test XLM: [transaction](https://stellar.expert/explorer/testnet/tx/abc98fb0dde29a9b077b4cd816ff3993df837f75472115c48902265f278f635e).

## Reviewer

- **Starts at:** the same link, without a wallet
- **Brings:** nothing

1. Sees the suppliers, the payments of the last seven days with their transactions, the balance, the limit, the waiting period and the people. All of it comes from the ledger, so it is the same in every browser.
2. Enters any Stellar address, or a domain, and asks whether the account would pay it. The network runs the account's own checks as if a clerk had asked, and the page shows the answer. Nothing is sent.

**Status:** run on testnet in a clean browser. The account refused the clerk's own wallet and another address, and allowed `clabs-ether.online`.

## Watcher

- **Starts at:** `make watch DOMAINS="acme.com" ACCOUNT=C...`
- **Brings:** a computer that stays on, and a webhook for warnings
- **Role enforced by:** nothing. It has no rights that others lack.

Submits each change in a supplier's DNS, renews proofs, and warns people about changed addresses.

**Status:** a scheduled job has run it on a test domain since December 2026. On 30 December 2026 the owner of `clabs-ether.online` changed its record. The watcher [proved the new address](https://stellar.expert/explorer/testnet/tx/a1bc6b3d66337a8fd5a28f4e3c630fe2c6a928a8187fa3cb582703a37d0874f6), warned about it and told the company account. It had done the same for two changes the day before, on the earlier contracts ([first](https://stellar.expert/explorer/testnet/tx/cd007f0d8cca94d4a24b90600fb48a2e6ebac11f7a3433ddeae890a9d11922e0), [second](https://stellar.expert/explorer/testnet/tx/626accea3aac055b3138277e729c6179fb5bc2e51867353eb5ec1018c7e3efa8)). The scheduled job now follows this domain too.

## Attacker

There is no page for this role. An attacker sends an address by email, registers a similar domain, steals a clerk's key, or breaks into a supplier's DNS. [Section 7 of the spec](spec.md#7-attacks) lists each attack with the test that covers it.
