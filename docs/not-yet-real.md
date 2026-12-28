# What is not real yet

The app contains no simulated roles, no invented data and no money of its own making. This list names what a visitor could still take for more than it is.

| # | Part | What is missing | What would make it real |
|---|---|---|---|
| 1 | A payment to a real domain | It has never happened. No domain has published a payment record | A domain below `.com`, `.net`, `.in` or `.online` with DNSSEC and the record |
| 2 | Waiting period | 60 seconds in the policy that the app uses. A company needs a day or more, to have time to react | A new deployment of the payee policy with one day |
| 3 | Network | Everything runs on Stellar testnet, with money that is worth nothing. Testnet is erased a few times a year | Mainnet, after the points under "Before mainnet" in the README |
| 4 | Varial | Tested with the extension built from its public source. The copy from the Chrome Web Store has not been tried | One run with the store's version |
| 5 | USDC | The app supports Circle's testnet USDC. Payments have only been made in XLM and in a token of the automated test | A run with USDC from Circle's faucet |

Test material that never reaches the app:

- `.test` domains, their public keys (`crates/testchain`) and the registry that trusts them serve the automated tests, `make demo` and the scheduled watcher.
- `web/test/stand-ins` replaces the wallet and DNS during `make browser-test`. That build goes to a folder of its own and is not published.

Limits of the product, which are not simulations, are in the README under "Limits".

## What is not built

| Area | What a company would need | Status |
|---|---|---|
| Several admins | Two people for each approval | The contract supports it. The page can only collect one signature |
| History | Payments older than seven days | On Stellar's explorers only. Public nodes forget events after seven days |
| Phones | A wallet that works in a phone's browser | Checking and reviewing work on phones. Signing needs the Varial extension on a computer |
| Changing the daily limit | New limits as the company grows | Needs a new account, because the contract has no function for it |
| Audit | An independent one | None so far |
