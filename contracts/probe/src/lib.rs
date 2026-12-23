//! Checks that a real domain's keys chain up to the real DNS root key, using
//! the same verifier as the registry. It stores nothing and names no payee.
//! No other contract calls it.
#![no_std]
#![deny(unsafe_code)]

use dnssec_host::{domain_text, with_steps, Error, HostCrypto, SignedSet};
use soroban_sdk::{contract, contractimpl, contracttype, Env, String, Vec};

/// A domain whose keys are proven.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Checked {
    pub domain: String,
    /// Earliest signature expiry in the chain.
    pub expires_at: u64,
}

#[contract]
pub struct Probe;

#[contractimpl]
impl Probe {
    /// Takes the first five steps of a proof: root keys, TLD DS, TLD keys,
    /// domain DS, domain keys.
    pub fn check(env: Env, chain: Vec<SignedSet>) -> Result<Checked, Error> {
        let now = env.ledger().timestamp();
        let checked = with_steps(&chain, |steps| {
            let anchors = [dnssec::ROOT_KSK_2024];
            let zone = dnssec::verify_zone_keys(&HostCrypto(&env), &anchors, steps, now)?;
            Ok(Checked {
                domain: domain_text(&env, &zone.name),
                expires_at: zone.expires_at,
            })
        })?;
        Ok(checked)
    }
}

#[cfg(test)]
mod test;
