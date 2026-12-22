//! DNSSEC chain verifier. Pure, `no_std`, no allocation, no storage, no clock.
//!
//! Input is already in signing order (RFC 4034 section 6, RFC 4035 section
//! 5.3), so the bytes that are parsed are exactly the bytes that were signed.
#![no_std]
#![forbid(unsafe_code)]

#[cfg(test)]
extern crate std;

mod crypto;
mod error;
mod name;
pub mod p256;
mod reader;
mod record;
pub mod rsa;

pub use crypto::Crypto;
pub use error::Error;
pub use name::Name;
pub use record::{
    DnsKey, Ds, Record, RrSet, Rrsig, ALG_P256_SHA256, ALG_RSA_SHA256, DIGEST_SHA256, TYPE_DNSKEY,
    TYPE_DS, TYPE_TXT,
};

#[cfg(test)]
mod tests;
