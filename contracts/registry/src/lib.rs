//! Stores the Stellar address each domain published, after checking the
//! domain's DNSSEC signatures from the DNS root down.
//!
//! There is no admin and no upgrade. The trusted root keys and the network are
//! set once, when the contract is deployed.
#![no_std]
#![deny(unsafe_code)]

extern crate alloc;

use alloc::vec::Vec as HeapVec;
use dnssec::{Payment, Proof};
use dnssec_host::{domain_text, with_steps, Error, HostCrypto, SignedSet};
use soroban_sdk::{
    address_payload::AddressPayload, contract, contractevent, contractimpl, contracttype, Address,
    BytesN, Env, String, Vec,
};

/// Storage lifetimes in ledgers, at about five seconds each. They only affect
/// rent: an archived record is restored before it is read, never reported as
/// missing, so replay protection does not depend on them.
const DAY: u32 = 17_280;
const RENEW_BELOW: u32 = 20 * DAY;
const RENEW_TO: u32 = 40 * DAY;

/// A root key trusted from deployment on: the fields of IANA's trust anchor.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Anchor {
    pub algorithm: u32,
    /// SHA-256 digest.
    pub digest: BytesN<32>,
    pub key_tag: u32,
}

/// Which `net=` record this registry reads.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Network {
    Testnet,
    Public,
}

/// The address a domain can be paid at.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Binding {
    pub address: Address,
    /// Last second at which the binding may be used.
    pub expires_at: u64,
    /// When this address was first proven. Reset only by a change of address.
    pub since: u64,
    /// When the domain signed the record.
    pub signed_at: u64,
}

/// Emitted for every accepted proof. No `address` means the domain asked not
/// to be paid.
#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proven {
    #[topic]
    pub domain: String,
    pub address: Option<Address>,
    pub expires_at: u64,
    pub since: u64,
    pub signed_at: u64,
}

#[contracttype]
enum Key {
    Anchors,
    Network,
    Domain(String),
}

/// The latest record proven for a domain. It is never deleted, because rule 14
/// must hold after the binding expires.
#[contracttype]
#[derive(Clone)]
struct Latest {
    /// `None` for `addr=none`.
    address: Option<Address>,
    expires_at: u64,
    since: u64,
    signed_at: u64,
}

impl Latest {
    fn payment(&self) -> Payment {
        let Some(address) = &self.address else {
            return Payment::Stopped;
        };
        match address.to_payload().expect("made from a payload") {
            AddressPayload::AccountIdPublicKeyEd25519(key) => Payment::Account(key.to_array()),
            AddressPayload::ContractIdHash(id) => Payment::Contract(id.to_array()),
        }
    }

    fn binding(&self, env: &Env) -> Option<Binding> {
        if env.ledger().timestamp() > self.expires_at {
            return None;
        }
        Some(Binding {
            address: self.address.clone()?,
            expires_at: self.expires_at,
            since: self.since,
            signed_at: self.signed_at,
        })
    }

    /// The record to keep once `proof` is accepted.
    fn after(env: &Env, current: Option<Self>, proof: &Proof) -> Result<Self, dnssec::Error> {
        let id = |bytes| BytesN::from_array(env, bytes);
        let payload = match &proof.payment {
            Payment::Account(key) => Some(AddressPayload::AccountIdPublicKeyEd25519(id(key))),
            Payment::Contract(hash) => Some(AddressPayload::ContractIdHash(id(hash))),
            Payment::Stopped => None,
        };
        let mut new = Self {
            address: payload.map(|payload| Address::from_payload(env, payload)),
            expires_at: proof.expires_at,
            since: env.ledger().timestamp(),
            signed_at: proof.signed_at,
        };
        if let Some(current) = current {
            dnssec::check_replacement(current.signed_at, &current.payment(), proof)?;
            if current.address == new.address {
                new.since = current.since;
                // Anyone may submit a proof, so one that expires sooner must
                // not cut short what an earlier proof established.
                new.expires_at = new.expires_at.max(current.expires_at);
            }
        }
        Ok(new)
    }
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    /// Refuses an empty list, or fields too large for a DNSSEC key.
    pub fn __constructor(env: Env, anchors: Vec<Anchor>, network: Network) {
        assert!(!anchors.is_empty(), "no anchors");
        for anchor in anchors.iter() {
            trusted(anchor);
        }
        let storage = env.storage().instance();
        storage.set(&Key::Anchors, &anchors);
        storage.set(&Key::Network, &network);
    }

    /// Checks a proof and stores the address it proves. Anyone may call this:
    /// a proof is either valid or not. Returns nothing for `addr=none`.
    ///
    /// Apart from the errors listed, a wrong P-256 signature or key fails with
    /// the host's own cryptography error.
    pub fn prove(env: Env, chain: Vec<SignedSet>) -> Result<Option<Binding>, Error> {
        let anchors: HeapVec<_> = Self::anchors(env.clone()).iter().map(trusted).collect();
        let network = match Self::network(env.clone()) {
            Network::Testnet => dnssec::Network::Testnet,
            Network::Public => dnssec::Network::Public,
        };
        let now = env.ledger().timestamp();
        let storage = env.storage().persistent();

        let (domain, latest) = with_steps(&chain, |steps| {
            let proof = dnssec::verify(&HostCrypto(&env), &anchors, steps, network, now)?;
            let domain = domain_text(&env, &proof.zone);
            let current = storage.get(&Key::Domain(domain.clone()));
            Ok((domain, Latest::after(&env, current, &proof)?))
        })?;

        let key = Key::Domain(domain.clone());
        storage.set(&key, &latest);
        storage.extend_ttl(&key, RENEW_BELOW, RENEW_TO);
        env.storage().instance().extend_ttl(RENEW_BELOW, RENEW_TO);
        Proven {
            domain,
            address: latest.address.clone(),
            expires_at: latest.expires_at,
            since: latest.since,
            signed_at: latest.signed_at,
        }
        .publish(&env);
        Ok(latest.binding(&env))
    }

    /// The address to pay for a lowercase domain such as `acme.com`. Nothing
    /// if it was never proven, has expired, or the domain published `none`.
    pub fn resolve(env: Env, domain: String) -> Option<Binding> {
        let latest: Latest = env.storage().persistent().get(&Key::Domain(domain))?;
        latest.binding(&env)
    }

    /// The root keys this registry trusts.
    pub fn anchors(env: Env) -> Vec<Anchor> {
        env.storage().instance().get(&Key::Anchors).unwrap()
    }

    /// The network whose records this registry reads.
    pub fn network(env: Env) -> Network {
        env.storage().instance().get(&Key::Network).unwrap()
    }
}

fn trusted(anchor: Anchor) -> dnssec::Anchor {
    dnssec::Anchor {
        key_tag: anchor.key_tag.try_into().expect("key tag"),
        algorithm: anchor.algorithm.try_into().expect("algorithm"),
        digest: anchor.digest.to_array(),
    }
}

#[cfg(test)]
mod test;
