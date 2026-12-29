# What is not real yet

The app contains no simulated roles, no invented data and no money of its own making. This list names what a visitor could still take for more than it is.

| # | Part | What is missing | What would make it real |
|---|---|---|---|
| 1 | A payment to a real domain | It has never happened. No domain has published a payment record | A domain below `.com`, `.net`, `.in` or `.online` with DNSSEC and the record |
| 2 | One-day waiting period | The policy is deployed and accounts use it, but no payment has waited a full day yet | A payment one day after a domain is approved |
| 3 | Network | Everything runs on Stellar testnet, with money that is worth nothing. Testnet is erased a few times a year | Mainnet, after the points under "Before mainnet" in the README |
| 4 | Varial | Tested with the extension built from its public source. The copy from the Chrome Web Store has not been tried | One run with the store's version |
| 5 | USDC | An account has been opened in Circle's testnet USDC and funded with it. No supplier has been paid in it | A supplier's wallet that accepts USDC, and a domain that names it |

Test material that never reaches the app:

- `.test` domains, their public keys (`crates/testchain`) and the registry that trusts them serve the automated tests, `make demo` and the scheduled watcher.
- `web/test/stand-ins` replaces the wallet and DNS during `make browser-test`. That build goes to a folder of its own and is not published.

Limits of the product, which are not simulations, are in the README under "Limits".

## What is not built

| Area | What a company would need | Status |
|---|---|---|
| History | Payments older than seven days | On Stellar's explorers only. Public nodes forget events after seven days |
| Phones | A wallet that works in a phone's browser | Checking and reviewing work on phones. Signing needs the Varial extension on a computer |
| Two of three admins | Admin actions that go on when one key is lost | Every admin has to sign. A threshold needs one more policy contract |
| Audit | An independent one | None so far |
