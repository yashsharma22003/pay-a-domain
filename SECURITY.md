# Security

This is a hackathon project. It runs on Stellar testnet, has not been audited and should not hold real money.

## Report a problem

Please use GitHub's [private report form](https://github.com/yashsharma22003/pay-a-domain/security/advisories/new) for anything that would let someone be paid at an address that no approved domain published, get a forged or old proof accepted, or lock up an account's money. If the form is not available, open an issue that says you found something, without the details. For everything else, open a normal issue.

A failing test helps most. The ones in `integration-tests` run the contracts as they are deployed.

## Already known

- What the design does not stop: the attacks marked "not stopped" in [the spec](docs/spec.md#7-attacks).
- How money can get stuck, and how to prepare: [lost keys](docs/spec.md#13-lost-keys-and-money-that-gets-stuck).
- The keys in `crates/testchain` and `crates/dnssec/fixtures` are public on purpose. They sign only for the demo registry.
