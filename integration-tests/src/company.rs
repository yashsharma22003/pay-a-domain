//! A company with an account, two admins, two clerks and a token balance.
use crate::types::*;
use dnssec_host::SignedSet;
use registry::{Anchor, Network, Registry, RegistryClient};
use soroban_sdk::{
    address_payload::AddressPayload,
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contractimpl, contracttype,
    crypto::Hash,
    testutils::Ledger,
    vec,
    xdr::{
        Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs,
        Limits, ScErrorType, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Error, IntoVal, Map, MuxedAddress, String, Symbol, TryFromVal,
    Val, Vec,
};
use std::cell::Cell;
use testchain::Request;

pub const NOW: u64 = 1_800_000_000;
pub const HOUR: u64 = 60 * 60;
pub const DAY: u64 = 24 * HOUR;
pub const WAIT: u64 = 2 * DAY;
pub const LIMIT: i128 = 1_000;
pub const FUNDS: i128 = 10_000;

const LEDGER: u32 = 100_000;
const SIGNATURE_EXPIRATION: u32 = LEDGER + 1_000;

// Rules made by the account's constructor.
pub const MANAGE_ACCOUNT: u32 = 0;
pub const MANAGE_DOMAINS: u32 = 1;
pub const PAY: u32 = 2;

/// Stands in for a person's wallet: approves whatever it is asked to, but only
/// if an authorization entry for it is attached.
#[contract]
struct Wallet;

#[contractimpl]
impl CustomAccountInterface for Wallet {
    type Error = Error;
    type Signature = Val;

    fn __check_auth(
        _env: Env,
        _payload: Hash<32>,
        _signature: Val,
        _contexts: Vec<Context>,
    ) -> Result<(), Error> {
        Ok(())
    }
}

/// A token with the calls that could move an account's funds.
#[contract]
struct Token;

#[contracttype]
enum TokenKey {
    Balance(Address),
}

#[contractimpl]
impl Token {
    pub fn mint(env: Env, to: Address, amount: i128) {
        let balance = Self::balance(env.clone(), to.clone()) + amount;
        env.storage()
            .instance()
            .set(&TokenKey::Balance(to), &balance);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        let key = TokenKey::Balance(id);
        env.storage().instance().get(&key).unwrap_or(0)
    }

    pub fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        Self::mint(env.clone(), from, -amount);
        Self::mint(env, to.address(), amount);
    }

    pub fn approve(_env: Env, from: Address, _spender: Address, _amount: i128, _until: u32) {
        from.require_auth();
    }

    pub fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        Self::mint(env, from, -amount);
    }

    /// Takes the same types of arguments as `transfer`.
    pub fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        Self::mint(env, from, -amount);
    }
}

pub struct Company {
    pub env: Env,
    pub registry: RegistryClient<'static>,
    pub policy: Address,
    pub limit: Address,
    pub token: Address,
    pub account: Address,
    pub admins: [Address; 2],
    pub clerks: [Address; 2],
    nonce: Cell<i64>,
}

/// Reads a contract built by `stellar contract build`.
fn wasm(name: &str) -> std::vec::Vec<u8> {
    let path = format!(
        "{}/../target/wasm32v1-none/release/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}. Run `make build` first."))
}

impl Company {
    pub fn new() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        env.ledger().set_sequence_number(LEDGER);

        let root = testchain::anchor();
        let anchors = vec![
            &env,
            Anchor {
                algorithm: root.algorithm.into(),
                digest: BytesN::from_array(&env, &root.digest),
                key_tag: root.key_tag.into(),
            },
        ];
        let registry = env.register(Registry, (anchors, Network::Testnet));
        let policy = env.register(wasm("payee_policy").as_slice(), (registry.clone(), WAIT));
        let limit = env.register(wasm("spending_limit").as_slice(), ());
        let token = env.register(Token, ());
        let admins = [(); 2].map(|_| env.register(Wallet, ()));
        let clerks = [(); 2].map(|_| env.register(Wallet, ()));

        let contracts = Contracts {
            payee_policy: policy.clone(),
            spending_limit: limit.clone(),
            token: token.clone(),
        };
        let params = Limit {
            period_ledgers: 17_280,
            spending_limit: LIMIT,
        };
        let args = (
            signers(&env, &admins),
            signers(&env, &clerks),
            contracts,
            params,
        );
        let account = env.register(wasm("account").as_slice(), args);
        TokenClient::new(&env, &token).mint(&account, &FUNDS);

        Self {
            registry: RegistryClient::new(&env, &registry),
            env,
            policy,
            limit,
            token,
            account,
            admins,
            clerks,
            nonce: Cell::new(0),
        }
    }

    /// A company that has approved acme.test, proven and linked its address
    /// `supplier(1)`, and waited long enough to pay it.
    pub fn ready_to_pay() -> Self {
        let c = Self::new();
        c.approve("acme.test").unwrap();
        c.prove("acme.test", 1);
        c.link("acme.test").unwrap();
        c.pass(WAIT);
        c
    }

    /// A key that the account does not know yet.
    pub fn wallet(&self) -> Address {
        self.env.register(Wallet, ())
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn pass(&self, seconds: u64) {
        self.env.ledger().set_timestamp(self.now() + seconds);
    }

    pub fn text(&self, text: &str) -> String {
        String::from_str(&self.env, text)
    }

    pub fn val(&self, value: impl IntoVal<Env, Val>) -> Val {
        value.into_val(&self.env)
    }

    /// The account a supplier publishes.
    pub fn supplier(&self, seed: u8) -> Address {
        let key = BytesN::from_array(&self.env, &[seed; 32]);
        Address::from_payload(&self.env, AddressPayload::AccountIdPublicKeyEd25519(key))
    }

    /// Publishes a supplier's address, signed now for 30 days, and proves it.
    pub fn prove(&self, domain: &str, seed: u8) {
        let address = format!("{}", self.supplier(seed).to_string());
        self.publish(domain, &address, 30 * DAY);
    }

    pub fn publish(&self, domain: &str, address: &str, valid: u64) {
        let sets = testchain::sign(&Request {
            zone: domain.into(),
            payment: format!("v=sp1; net=testnet; addr={address}"),
            signed_at: self.now() as u32,
            expires_at: (self.now() + valid) as u32,
        });
        let host = |bytes: &[u8]| Bytes::from_slice(&self.env, bytes);
        let sets = sets.iter().map(|set| SignedSet {
            data: host(&set.data),
            signature: host(&set.signature),
        });
        self.registry.prove(&Vec::from_iter(&self.env, sets));
    }

    pub fn link(&self, domain: &str) -> Result<Payee, u32> {
        // Nobody signs this.
        self.env.set_auths(&[]);
        let args = vec![
            &self.env,
            self.val(&self.account),
            self.val(self.text(domain)),
        ];
        let result = self.env.try_invoke_contract::<Payee, Error>(
            &self.policy,
            &Symbol::new(&self.env, "link"),
            args,
        );
        result.map(Result::unwrap).map_err(|e| code(e.unwrap()))
    }

    /// What the policy says the account can pay for a domain.
    pub fn payee(&self, domain: &str) -> Option<Payee> {
        self.env.invoke_contract(
            &self.policy,
            &Symbol::new(&self.env, "payee"),
            vec![
                &self.env,
                self.val(&self.account),
                self.val(self.text(domain)),
            ],
        )
    }

    pub fn approve(&self, domain: &str) -> Result<(), u32> {
        self.manage_domain("approve_domain", domain)
    }

    pub fn remove(&self, domain: &str) -> Result<(), u32> {
        self.manage_domain("remove_domain", domain)
    }

    fn manage_domain(&self, function: &str, domain: &str) -> Result<(), u32> {
        let args = vec![
            &self.env,
            self.val(&self.account),
            self.val(self.text(domain)),
        ];
        self.as_admins(MANAGE_DOMAINS, &self.policy, function, args)
    }

    /// Admins take a policy off the payment rule.
    pub fn remove_policy(&self, policy: &Address) -> Result<(), u32> {
        let id: u32 = self.env.invoke_contract(
            &self.account,
            &Symbol::new(&self.env, "get_policy_id"),
            vec![&self.env, self.val(policy)],
        );
        let args = vec![&self.env, self.val(PAY), self.val(id)];
        self.as_admins(MANAGE_ACCOUNT, &self.account, "remove_policy", args)
    }

    pub fn as_admins(
        &self,
        rule: u32,
        target: &Address,
        function: &str,
        args: Vec<Val>,
    ) -> Result<(), u32> {
        self.call(
            &[&self.admins[0], &self.admins[1]],
            rule,
            target,
            function,
            args,
        )
    }

    /// One clerk sends tokens from the account.
    pub fn pay(&self, to: &Address, amount: i128) -> Result<(), u32> {
        let args = vec![
            &self.env,
            self.val(&self.account),
            self.val(to),
            self.val(amount),
        ];
        self.call(&[&self.clerks[0]], PAY, &self.token, "transfer", args)
    }

    pub fn balance(&self, of: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(of)
    }

    /// Calls a contract with the account's authorization, given by `wallets`
    /// under `rule`. On refusal, returns the code of the contract error.
    ///
    /// The host reports every failed authorization as the same general error,
    /// so the reason is read by running the account's own check once more.
    pub fn call(
        &self,
        wallets: &[&Address],
        rule: u32,
        target: &Address,
        function: &str,
        args: Vec<Val>,
    ) -> Result<(), u32> {
        let env = &self.env;
        let xdr_args = args.iter().map(|arg| scval(env, arg)).collect();
        let invocation = invocation(target, function, xdr_args);
        let mut signers = Map::new(env);
        for wallet in wallets {
            signers.set(Signer::Delegated((*wallet).clone()), Bytes::new(env));
        }
        let payload = AuthPayload {
            context_rule_ids: vec![env, rule],
            signers,
        };
        let nonce = self.next_nonce();
        let digest = signature_payload(env, nonce, &invocation);
        let function = Symbol::new(env, function);

        let entry = auth_entry(
            &self.account,
            nonce,
            scval(env, payload.clone()),
            invocation,
        );
        let mut entries = self.wallet_entries(wallets, rule, &digest);
        entries.push(entry);
        env.set_auths(&entries);
        let result = env.try_invoke_contract::<Val, Error>(target, &function, args.clone());
        let Err(error) = result else { return Ok(()) };

        env.set_auths(&self.wallet_entries(wallets, rule, &digest));
        let context = Context::Contract(ContractContext {
            contract: target.clone(),
            fn_name: function,
            args,
        });
        let checked = env.try_invoke_contract_check_auth::<Error>(
            &self.account,
            &digest,
            payload.into_val(env),
            &vec![env, context],
        );
        // If the authorization is fine, the called contract refused.
        Err(code(match checked {
            Err(reason) => reason.unwrap(),
            Ok(()) => error.unwrap(),
        }))
    }

    fn next_nonce(&self) -> i64 {
        self.nonce.set(self.nonce.get() + 1);
        self.nonce.get()
    }

    fn wallet_entries(
        &self,
        wallets: &[&Address],
        rule: u32,
        digest: &BytesN<32>,
    ) -> std::vec::Vec<SorobanAuthorizationEntry> {
        let preimage = AuthDigestPreimage {
            account: self.account.clone(),
            context_rule_ids: vec![&self.env, rule],
            signature_payload: digest.clone(),
        };
        let approval = invocation(
            &self.account,
            "__check_auth",
            std::vec![scval(&self.env, preimage)],
        );
        wallets
            .iter()
            .map(|wallet| auth_entry(wallet, self.next_nonce(), ScVal::Void, approval.clone()))
            .collect()
    }
}

fn signers(env: &Env, wallets: &[Address]) -> Vec<Signer> {
    Vec::from_iter(env, wallets.iter().cloned().map(Signer::Delegated))
}

/// The code of a contract error. Any other failure is a mistake in the test.
fn code(error: Error) -> u32 {
    assert!(error.is_type(ScErrorType::Contract), "{error:?}");
    error.get_code()
}

fn scval(env: &Env, value: impl IntoVal<Env, Val>) -> ScVal {
    ScVal::try_from_val(env, &value.into_val(env)).unwrap()
}

fn invocation(
    contract: &Address,
    function: &str,
    args: std::vec::Vec<ScVal>,
) -> SorobanAuthorizedInvocation {
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: function.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: VecM::default(),
    }
}

fn auth_entry(
    address: &Address,
    nonce: i64,
    signature: ScVal,
    root_invocation: SorobanAuthorizedInvocation,
) -> SorobanAuthorizationEntry {
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: address.into(),
            nonce,
            signature_expiration_ledger: SIGNATURE_EXPIRATION,
            signature,
        }),
        root_invocation,
    }
}

/// What the host asks an address to sign for an invocation.
fn signature_payload(
    env: &Env,
    nonce: i64,
    invocation: &SorobanAuthorizedInvocation,
) -> BytesN<32> {
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: XdrHash(env.ledger().get().network_id),
        nonce,
        signature_expiration_ledger: SIGNATURE_EXPIRATION,
        invocation: invocation.clone(),
    });
    let xdr = preimage.to_xdr(Limits::none()).unwrap();
    env.crypto()
        .sha256(&Bytes::from_slice(env, &xdr))
        .to_bytes()
}
