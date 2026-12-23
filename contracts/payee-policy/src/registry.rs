//! The part of the registry contract this policy uses. Declared again here
//! because the registry is built with a newer SDK.
use soroban_sdk::{contractclient, contracttype, Address, Env, String};

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Binding {
    pub address: Address,
    pub expires_at: u64,
    pub since: u64,
    pub signed_at: u64,
}

#[contractclient(name = "RegistryClient")]
#[allow(dead_code)] // only the generated client is used
pub trait Registry {
    fn resolve(env: Env, domain: String) -> Option<Binding>;
}
