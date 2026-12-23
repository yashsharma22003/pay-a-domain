//! Example: pays grants to domains instead of addresses.
//!
//! The administrator writes down who gets a grant by domain. Where the money
//! goes is up to the domain, and is looked up in the registry at the moment of
//! payment. See docs/integrate.md.
#![no_std]
#![deny(unsafe_code)]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, Env, String,
};

/// The part of the registry a paying contract needs. Copy these two items.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Binding {
    pub address: Address,
    /// Last second at which the address may be used.
    pub expires_at: u64,
    /// When the registry first saw this address for the domain.
    pub since: u64,
    /// When the domain signed the record.
    pub signed_at: u64,
}

#[contractclient(name = "RegistryClient")]
#[allow(dead_code)] // only the generated client is used
pub trait Registry {
    fn resolve(env: Env, domain: String) -> Option<Binding>;
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    /// No grant for this domain, or it was paid already.
    NoGrant = 2,
    /// Never proven, expired, or the domain asked not to be paid.
    NoCurrentAddress = 3,
    /// The domain changed its address too recently.
    TooEarly = 4,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Settings {
    pub admin: Address,
    pub registry: Address,
    pub token: Address,
    /// Seconds an address must have been known before it is paid. Gives the
    /// domain's owner time to notice that someone else changed the record.
    pub waiting_period: u64,
}

#[contracttype]
enum Key {
    Settings,
    Grant(String),
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Paid {
    #[topic]
    pub domain: String,
    pub address: Address,
    pub amount: i128,
}

#[contract]
pub struct GrantPayout;

#[contractimpl]
impl GrantPayout {
    pub fn __constructor(env: Env, settings: Settings) {
        env.storage().instance().set(&Key::Settings, &settings);
    }

    /// Awards a grant, or changes one that is not paid yet.
    pub fn award(env: Env, domain: String, amount: i128) -> Result<(), Error> {
        settings(&env).admin.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        env.storage().persistent().set(&Key::Grant(domain), &amount);
        Ok(())
    }

    /// Pays a grant to the domain's current address. Anyone may call this,
    /// because the caller has no say in where the money goes.
    pub fn pay(env: Env, domain: String) -> Result<Address, Error> {
        let Settings {
            registry,
            token,
            waiting_period,
            ..
        } = settings(&env);
        let key = Key::Grant(domain.clone());
        let amount: i128 = env.storage().persistent().get(&key).ok_or(Error::NoGrant)?;

        let Binding { address, since, .. } = RegistryClient::new(&env, &registry)
            .resolve(&domain)
            .ok_or(Error::NoCurrentAddress)?;
        if env.ledger().timestamp() < since.saturating_add(waiting_period) {
            return Err(Error::TooEarly);
        }

        env.storage().persistent().remove(&key);
        token::Client::new(&env, &token).transfer(
            &env.current_contract_address(),
            &address,
            &amount,
        );
        Paid {
            domain,
            address: address.clone(),
            amount,
        }
        .publish(&env);
        Ok(address)
    }
}

fn settings(env: &Env) -> Settings {
    env.storage().instance().get(&Key::Settings).unwrap()
}

#[cfg(test)]
mod test;
