//! OpenZeppelin's spending limit policy, unchanged, as a contract of its own.
//! It caps what a stolen clerk key could send to real suppliers.
#![no_std]
#![deny(unsafe_code)]

use soroban_sdk::{auth::Context, contract, contractimpl, Address, Env, Vec};
use stellar_accounts::{
    policies::{
        spending_limit::{self, SpendingLimitAccountParams, SpendingLimitData},
        Policy,
    },
    smart_account::{ContextRule, Signer},
};

#[contract]
pub struct SpendingLimit;

#[contractimpl]
impl SpendingLimit {
    pub fn get_spending_limit_data(
        env: Env,
        context_rule_id: u32,
        smart_account: Address,
    ) -> SpendingLimitData {
        spending_limit::get_spending_limit_data(&env, context_rule_id, &smart_account)
    }
}

#[contractimpl]
impl Policy for SpendingLimit {
    type AccountParams = SpendingLimitAccountParams;

    fn enforce(
        env: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        spending_limit::enforce(
            env,
            &context,
            &authenticated_signers,
            &context_rule,
            &smart_account,
        );
    }

    fn install(
        env: &Env,
        install_params: SpendingLimitAccountParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        spending_limit::install(env, &install_params, &context_rule, &smart_account);
    }

    fn uninstall(env: &Env, context_rule: ContextRule, smart_account: Address) {
        spending_limit::uninstall(env, &context_rule, &smart_account);
    }
}
