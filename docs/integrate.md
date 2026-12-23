# Pay domains from your own contract

Any contract on testnet can ask the registry where a domain wants to be paid. You need no permission, no key and no account from this project. The full example is [examples/grant-payout](../examples/grant-payout/src/lib.rs), a contract that awards grants to domains and looks up the address when it pays.

## 1. Declare the registry

Copy this into your contract. It is all you need, and you add no dependency.

```rust
#[contracttype]
pub struct Binding {
    pub address: Address,
    pub expires_at: u64,
    pub since: u64,
    pub signed_at: u64,
}

#[contractclient(name = "RegistryClient")]
pub trait Registry {
    fn resolve(env: Env, domain: String) -> Option<Binding>;
}
```

## 2. Ask before you pay

```rust
let binding = RegistryClient::new(&env, &registry)
    .resolve(&domain)
    .ok_or(Error::NoCurrentAddress)?;
if env.ledger().timestamp() < binding.since.saturating_add(waiting_period) {
    return Err(Error::TooEarly);
}
token::Client::new(&env, &token).transfer(&payer, &binding.address, &amount);
```

Three things to get right:

- **Store the domain, not the address.** Look the address up in the same call that pays. An address you saved last week may no longer be the domain's.
- **Keep the waiting period.** `since` is when the registry first saw this address. If someone breaks into the domain's DNS account, the wait is what gives the owner time to notice. A day or more is sensible.
- **Treat nothing as "do not pay".** `resolve` returns nothing if the domain was never proven, if the proof has expired, or if the domain asked not to be paid.

Domains are lowercase, without a final dot: `acme.com`.

## 3. Choose a registry

| Registry | Trusts | Use it for |
|---|---|---|
| `CCA2HKOQU4JNJCBNWUHVCXTYOCKGLKDE3MCNEMYBDESF66UNYZIS2PP4` | The DNS root key | Real domains |
| `CCA5YYIUIHNPLPQ5SBECOXQAFPPOSFOIO5UH7U6NIF5YOSU6HPFWCPZS` | A test key that is public | Trying it with `.test` domains. Never for anything of value |

Both are on testnet and run the same code. Pass the address in your constructor, so that nobody can swap the registry later.

## 4. Keep the proof fresh

A proof lasts seven days at most, and only about one day if the DNS provider signs a day ahead, as Cloudflare does. Anyone can submit the next one:

```sh
make watch DOMAINS="acme.com other.net"
```

This looks at each domain's DNS every two minutes. It submits a proof when the address changes, when the domain stops payments, and before a proof runs out. You do not have to trust whoever runs it, because the registry checks every signature.

## Try it

With [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30 and a funded testnet key called `me`:

```sh
stellar contract build
stellar contract deploy --wasm target/wasm32v1-none/release/grant_payout.wasm \
  --source-account me --network testnet -- --settings '{
    "admin": "G...", "token": "C...", "waiting_period": 60,
    "registry": "CCA5YYIUIHNPLPQ5SBECOXQAFPPOSFOIO5UH7U6NIF5YOSU6HPFWCPZS" }'
stellar contract invoke --id C... --source-account me --network testnet -- \
  award --domain acme.test --amount 1000000000
stellar contract invoke --id C... --source-account me --network testnet -- \
  pay --domain acme.test
```

Send the contract some of the token before the last step. On 23 December 2026 this paid 100 test XLM to the address of `acme.test`: [transaction](https://stellar.expert/explorer/testnet/tx/977d0a3c5c0e2731b90ae50fa39f6bffdc71fd75e9cdfcc3496ed24befeae77a).
