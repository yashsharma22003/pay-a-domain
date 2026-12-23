//! A company's account, built on OpenZeppelin's smart account. Clerks can
//! only send one token, and only through the payee policy. Admins manage the
//! account and the approved domains, but cannot send the token around the
//! policy either.
//!
//! Three things keep that true:
//! - The constructor creates every rule. There is no default rule, which would
//!   match any call.
//! - A rule for any contract other than this account and the payee policy must
//!   carry the payee policy, and the policy cannot be taken off a rule.
//! - There is no `execute` function. A call this contract makes itself needs no
//!   signature check, so `execute` would let admins skip the token's rules.
//!
//! There is no upgrade function.
#![no_std]
#![deny(unsafe_code)]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    map, panic_with_error, Address, BytesN, Env, IntoVal, Map, String, Val, Vec,
};
use stellar_accounts::{
    policies::spending_limit::SpendingLimitAccountParams,
    smart_account::{
        self, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer, SmartAccount,
        SmartAccountError,
    },
};

/// Rule IDs created by the constructor. Whoever signs must name the rule.
pub const RULE_MANAGE_ACCOUNT: u32 = 0;
pub const RULE_MANAGE_DOMAINS: u32 = 1;
pub const RULE_PAY: u32 = 2;

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// The rule would allow calls that the payee policy does not see.
    RuleSkipsPayeePolicy = 200,
    /// Remove the whole rule instead.
    PayeePolicyIsRequired = 201,
    NoAdmins = 202,
    NoClerks = 203,
}

/// Contracts the account pays through.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Contracts {
    pub payee_policy: Address,
    pub spending_limit: Address,
    pub token: Address,
}

#[contracttype]
enum Key {
    PayeePolicy,
}

#[contract]
pub struct Account;

#[contractimpl]
impl Account {
    /// Admin actions need every admin's signature. A payment needs one clerk's
    /// and stays within `limit`.
    pub fn __constructor(
        env: Env,
        admins: Vec<Signer>,
        clerks: Vec<Signer>,
        contracts: Contracts,
        limit: SpendingLimitAccountParams,
    ) {
        if admins.is_empty() {
            panic_with_error!(&env, Error::NoAdmins);
        }
        if clerks.is_empty() {
            panic_with_error!(&env, Error::NoClerks);
        }
        let Contracts {
            payee_policy,
            spending_limit,
            token,
        } = contracts;
        env.storage()
            .instance()
            .set(&Key::PayeePolicy, &payee_policy);

        let none = Map::new(&env);
        let pay_policies = map![
            &env,
            (payee_policy.clone(), ().into_val(&env)),
            (spending_limit, limit.into_val(&env)),
        ];
        let account = env.current_contract_address();
        for (id, name, target, signers, policies) in [
            (
                RULE_MANAGE_ACCOUNT,
                "manage account",
                account,
                &admins,
                &none,
            ),
            (
                RULE_MANAGE_DOMAINS,
                "manage domains",
                payee_policy,
                &admins,
                &none,
            ),
            (RULE_PAY, "pay", token, &clerks, &pay_policies),
        ] {
            let name = String::from_str(&env, name);
            let target = ContextRuleType::CallContract(target);
            let rule =
                smart_account::add_context_rule(&env, &target, &name, None, signers, policies);
            assert!(rule.id == id);
        }
    }

    pub fn payee_policy(env: Env) -> Address {
        env.storage().instance().get(&Key::PayeePolicy).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for Account {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        smart_account::do_check_auth(&env, &signature_payload, &signatures, &auth_contexts)
    }
}

/// OpenZeppelin's management functions. Each needs the account's own
/// authorization, which only rule 0 can give.
#[contractimpl(contracttrait)]
impl SmartAccount for Account {
    fn add_context_rule(
        env: &Env,
        context_type: ContextRuleType,
        name: String,
        valid_until: Option<u32>,
        signers: Vec<Signer>,
        policies: Map<Address, Val>,
    ) -> ContextRule {
        let account = env.current_contract_address();
        account.require_auth();
        let payee_policy = Account::payee_policy(env.clone());
        let safe = match &context_type {
            ContextRuleType::CallContract(target) => {
                *target == account || *target == payee_policy || policies.contains_key(payee_policy)
            }
            _ => false,
        };
        if !safe {
            panic_with_error!(env, Error::RuleSkipsPayeePolicy);
        }
        smart_account::add_context_rule(env, &context_type, &name, valid_until, &signers, &policies)
    }

    fn remove_policy(env: &Env, context_rule_id: u32, policy_id: u32) {
        env.current_contract_address().require_auth();
        let payee_policy = Account::payee_policy(env.clone());
        if policy_id == smart_account::get_policy_id(env, &payee_policy) {
            panic_with_error!(env, Error::PayeePolicyIsRequired);
        }
        smart_account::remove_policy(env, context_rule_id, policy_id);
    }
}
