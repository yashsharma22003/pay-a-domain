//! DNSSEC chain verifier. Pure, `no_std`, no allocation, no storage, no clock.
//!
//! Input is already in signing order (RFC 4034 section 6, RFC 4035 section
//! 5.3), so the bytes that are parsed are exactly the bytes that were signed.
#![no_std]
#![forbid(unsafe_code)]

#[cfg(test)]
extern crate std;

mod chain;
mod crypto;
pub mod ed25519;
mod error;
mod name;
pub mod p256;
pub mod payment;
mod reader;
mod record;
pub mod rsa;

pub use chain::{
    check_replacement, verify, verify_zone_keys, Anchor, Proof, ProvenZone, SignedSet,
    MAX_BINDING_SECONDS, ROOT_KSK_2024,
};
pub use crypto::Crypto;
pub use error::Error;
pub use name::Name;
pub use payment::{Network, Payment};
pub use record::{
    DnsKey, Ds, Record, RrSet, Rrsig, ALG_ED25519, ALG_P256_SHA256, ALG_RSA_SHA256, DIGEST_SHA256,
    TYPE_DNSKEY, TYPE_DS, TYPE_TXT,
};

#[cfg(test)]
mod tests;
