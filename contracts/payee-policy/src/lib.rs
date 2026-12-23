//! A policy for OpenZeppelin smart accounts. It allows a token transfer only
//! to an address that a domain approved by the account has published, as proven
//! in the registry.
//!
//! One deployment serves many accounts. Its registry and waiting period are
//! set once, so nobody can loosen them later, not even an account's admins.
#![no_std]
#![deny(unsafe_code)]

mod registry;

use registry::RegistryClient;
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Env, MuxedAddress, String, TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

/// Storage lifetimes in ledgers, at about five seconds each. They only affect
/// rent: archived entries are restored before use, never reported as missing.
const DAY: u32 = 17_280;
const RENEW_BELOW: u32 = 20 * DAY;
const RENEW_TO: u32 = 40 * DAY;

/// Longest domain name in text form.
const MAX_DOMAIN: usize = 253;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    // Setup
    /// The policy works only on a rule for one token contract.
    RuleNotForOneContract = 100,
    AlreadyInstalled = 101,
    NotInstalled = 102,
    /// Not a lowercase domain directly below a top-level domain.
    InvalidDomain = 103,
    /// The account has not approved this domain.
    DomainNotApproved = 104,

    // Payment
    /// None of the rule's signers signed.
    NotSigned = 110,
    /// The call is not on the token this rule is for.
    WrongToken = 111,
    /// Only `transfer` is allowed, with its usual arguments.
    NotATransfer = 112,
    /// The transfer is from some other account.
    WrongSender = 113,
    /// The amount is zero or negative.
    InvalidAmount = 114,
    /// The recipient is not linked to any domain.
    UnknownRecipient = 115,
    /// The registry has no current address for the domain: never proven,
    /// expired, or stopped by the domain itself.
    NoCurrentAddress = 116,
    /// The domain now publishes a different address.
    AddressChanged = 117,
    /// The address or the approval is still in its waiting period.
    TooEarly = 118,
}

#[contracttype]
enum Key {
    Registry,
    WaitingPeriod,
    /// The token of a rule: (account, rule ID).
    Token(Address, u32),
    /// When an account approved a domain: (account, domain).
    Approved(Address, String),
    /// The domain an account knows a recipient by: (account, recipient).
    Domain(Address, Address),
}

/// What an account can pay for an approved domain.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Payee {
    pub address: Address,
    /// Last second at which the address may be paid without a new proof.
    pub expires_at: u64,
    /// First second at which the address may be paid.
    pub payable_from: u64,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DomainApproved {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub domain: String,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DomainRemoved {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub domain: String,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Linked {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub domain: String,
    pub address: Address,
}

/// A payment this policy allowed. Other policies on the rule may still refuse
/// it, which undoes this event too.
#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PaymentAllowed {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub domain: String,
    pub address: Address,
    pub amount: i128,
}

#[contract]
pub struct PayeePolicy;

#[contractimpl]
impl PayeePolicy {
    /// `waiting_period` is in seconds. It runs from the later of two moments:
    /// when the registry first saw the address, and when the account approved
    /// the domain.
    pub fn __constructor(env: Env, registry: Address, waiting_period: u64) {
        let storage = env.storage().instance();
        storage.set(&Key::Registry, &registry);
        storage.set(&Key::WaitingPeriod, &waiting_period);
    }

    /// Lets an account pay a domain. Approving it again changes nothing.
    pub fn approve_domain(env: Env, smart_account: Address, domain: String) {
        smart_account.require_auth();
        check_domain(&env, &domain);
        let key = Key::Approved(smart_account.clone(), domain.clone());
        if !env.storage().persistent().has(&key) {
            set(&env, &key, &env.ledger().timestamp());
            DomainApproved {
                smart_account,
                domain,
            }
            .publish(&env);
        }
    }

    /// Stops all payments to a domain at once.
    pub fn remove_domain(env: Env, smart_account: Address, domain: String) {
        smart_account.require_auth();
        let key = Key::Approved(smart_account.clone(), domain.clone());
        if !env.storage().persistent().has(&key) {
            panic_with_error!(&env, Error::DomainNotApproved);
        }
        env.storage().persistent().remove(&key);
        DomainRemoved {
            smart_account,
            domain,
        }
        .publish(&env);
    }

    /// Records which domain the domain's current address belongs to, so that a
    /// transfer, which names only the address, can be traced back to it.
    ///
    /// Anyone may call this. It grants nothing: every payment checks the
    /// approval and the registry again.
    ///
    /// If two approved domains publish one address, the address stays with the
    /// domain that can be paid sooner. Otherwise one supplier could publish
    /// another's address and hold up its payments.
    pub fn link(env: Env, smart_account: Address, domain: String) -> Payee {
        let payee = current_payee(&env, &smart_account, &domain)
            .unwrap_or_else(|error| panic_with_error!(&env, error));
        let key = Key::Domain(smart_account.clone(), payee.address.clone());
        let known = get(&env, &key)
            .and_then(|other: String| current_payee(&env, &smart_account, &other).ok());
        if known.is_some_and(|known| {
            known.address == payee.address && known.payable_from <= payee.payable_from
        }) {
            return payee;
        }
        set(&env, &key, &domain);
        Linked {
            smart_account,
            domain,
            address: payee.address.clone(),
        }
        .publish(&env);
        payee
    }

    /// The address an account can pay for a domain, and from when. Nothing if
    /// the domain is not approved or has no current address.
    pub fn payee(env: Env, smart_account: Address, domain: String) -> Option<Payee> {
        current_payee(&env, &smart_account, &domain).ok()
    }

    pub fn registry(env: Env) -> Address {
        env.storage().instance().get(&Key::Registry).unwrap()
    }

    /// In seconds.
    pub fn waiting_period(env: Env) -> u64 {
        env.storage().instance().get(&Key::WaitingPeriod).unwrap()
    }
}

#[contractimpl]
impl Policy for PayeePolicy {
    type AccountParams = ();

    /// Called by the account for each payment. Refuses by panicking.
    fn enforce(
        env: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let allowed = check_payment(
            env,
            &context,
            &authenticated_signers,
            context_rule.id,
            &smart_account,
        );
        match allowed {
            Ok(event) => event.publish(env),
            Err(error) => panic_with_error!(env, error),
        }
    }

    fn install(env: &Env, _install_params: (), context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let ContextRuleType::CallContract(token) = context_rule.context_type else {
            panic_with_error!(env, Error::RuleNotForOneContract)
        };
        let key = Key::Token(smart_account, context_rule.id);
        if env.storage().persistent().has(&key) {
            panic_with_error!(env, Error::AlreadyInstalled);
        }
        set(env, &key, &token);
    }

    /// Approved domains are kept: they belong to the account, not to one rule.
    fn uninstall(env: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = Key::Token(smart_account, context_rule.id);
        if !env.storage().persistent().has(&key) {
            panic_with_error!(env, Error::NotInstalled);
        }
        env.storage().persistent().remove(&key);
    }
}

fn check_payment(
    env: &Env,
    context: &Context,
    signers: &Vec<Signer>,
    rule_id: u32,
    account: &Address,
) -> Result<PaymentAllowed, Error> {
    // The account leaves this check to the policy (see `do_check_auth`).
    if signers.is_empty() {
        return Err(Error::NotSigned);
    }
    let token: Address =
        get(env, &Key::Token(account.clone(), rule_id)).ok_or(Error::NotInstalled)?;
    let Context::Contract(call) = context else {
        return Err(Error::NotATransfer);
    };
    if call.contract != token {
        return Err(Error::WrongToken);
    }
    let (from, to, amount) = transfer_args(env, call).ok_or(Error::NotATransfer)?;
    if from != *account {
        return Err(Error::WrongSender);
    }
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }

    let domain: String =
        get(env, &Key::Domain(account.clone(), to.clone())).ok_or(Error::UnknownRecipient)?;
    let payee = current_payee(env, account, &domain)?;
    if payee.address != to {
        return Err(Error::AddressChanged);
    }
    if env.ledger().timestamp() < payee.payable_from {
        return Err(Error::TooEarly);
    }
    Ok(PaymentAllowed {
        smart_account: account.clone(),
        domain,
        address: to,
        amount,
    })
}

/// Sender, recipient and amount of a `transfer` call. A muxed recipient, which
/// is an account plus a reference number, is reduced to the account.
fn transfer_args(env: &Env, call: &ContractContext) -> Option<(Address, Address, i128)> {
    if call.fn_name != symbol_short!("transfer") || call.args.len() != 3 {
        return None;
    }
    let from = Address::try_from_val(env, &call.args.get(0)?).ok()?;
    let to = MuxedAddress::try_from_val(env, &call.args.get(1)?).ok()?;
    let amount = i128::try_from_val(env, &call.args.get(2)?).ok()?;
    Some((from, to.address(), amount))
}

fn current_payee(env: &Env, account: &Address, domain: &String) -> Result<Payee, Error> {
    let approved_at: u64 = get(env, &Key::Approved(account.clone(), domain.clone()))
        .ok_or(Error::DomainNotApproved)?;
    let registry = RegistryClient::new(env, &PayeePolicy::registry(env.clone()));
    let binding = registry.resolve(domain).ok_or(Error::NoCurrentAddress)?;
    let wait = PayeePolicy::waiting_period(env.clone());
    Ok(Payee {
        address: binding.address,
        expires_at: binding.expires_at,
        payable_from: binding.since.max(approved_at).saturating_add(wait),
    })
}

/// Catches typing mistakes. A name that the registry can never hold would
/// otherwise be approved and silently never work.
fn check_domain(env: &Env, domain: &String) {
    let mut buffer = [0u8; MAX_DOMAIN];
    let len = domain.len() as usize;
    let valid = len <= MAX_DOMAIN && {
        let text = &mut buffer[..len];
        domain.copy_into_slice(text);
        let labels = text.split(|b| *b == b'.');
        labels.clone().count() == 2
            && labels.clone().all(|label| {
                (1..=63).contains(&label.len())
                    && label
                        .iter()
                        .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
            })
    };
    if !valid {
        panic_with_error!(env, Error::InvalidDomain);
    }
}

fn get<T: TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key) -> Option<T> {
    let storage = env.storage().persistent();
    let value = storage.get(key)?;
    storage.extend_ttl(key, RENEW_BELOW, RENEW_TO);
    Some(value)
}

fn set<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &T) {
    let storage = env.storage().persistent();
    storage.set(key, value);
    storage.extend_ttl(key, RENEW_BELOW, RENEW_TO);
    env.storage().instance().extend_ttl(RENEW_BELOW, RENEW_TO);
}
