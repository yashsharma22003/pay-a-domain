//! Shared by the contracts: host cryptography, proof input and errors.
#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

mod error;

pub use error::Error;

use alloc::vec::Vec as HeapVec;
use soroban_sdk::{contracttype, Bytes, BytesN, Env, String, Vec};

/// One step of a proof.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedSet {
    /// RRSIG data without the signature, then the records in canonical order.
    pub data: Bytes,
    pub signature: Bytes,
}

/// Stellar's built-in SHA-256, P-256 and Ed25519.
pub struct HostCrypto<'e>(pub &'e Env);

impl dnssec::Crypto for HostCrypto<'_> {
    fn sha256(&self, data: &[u8]) -> [u8; 32] {
        let data = Bytes::from_slice(self.0, data);
        self.0.crypto().sha256(&data).to_array()
    }

    /// A bad key or signature aborts the call instead of returning false.
    fn verify_p256(&self, public_key: &[u8; 65], message: &[u8], signature: &[u8; 64]) -> bool {
        let digest = self.0.crypto().sha256(&Bytes::from_slice(self.0, message));
        self.0.crypto().secp256r1_verify(
            &BytesN::from_array(self.0, public_key),
            &digest,
            &BytesN::from_array(self.0, signature),
        );
        true
    }

    /// A bad key or signature aborts the call instead of returning false.
    fn verify_ed25519(&self, public_key: &[u8; 32], message: &[u8], signature: &[u8; 64]) -> bool {
        self.0.crypto().ed25519_verify(
            &BytesN::from_array(self.0, public_key),
            &Bytes::from_slice(self.0, message),
            &BytesN::from_array(self.0, signature),
        );
        true
    }
}

/// Copies a proof out of the host and hands it to `check`.
pub fn with_steps<T>(
    chain: &Vec<SignedSet>,
    check: impl FnOnce(&[dnssec::SignedSet]) -> Result<T, dnssec::Error>,
) -> Result<T, dnssec::Error> {
    let owned: HeapVec<_> = chain
        .iter()
        .map(|set| (set.data.to_alloc_vec(), set.signature.to_alloc_vec()))
        .collect();
    let steps: HeapVec<_> = owned
        .iter()
        .map(|(data, signature)| dnssec::SignedSet { data, signature })
        .collect();
    check(&steps)
}

/// `acme.com` for a name in wire format. No label can contain a dot, so two
/// names never share a text form.
pub fn domain_text(env: &Env, name: &dnssec::Name) -> String {
    let mut text = HeapVec::with_capacity(name.as_bytes().len());
    let mut rest = *name;
    while let Some((label, parent)) = rest.split_first() {
        if !text.is_empty() {
            text.push(b'.');
        }
        text.extend_from_slice(label);
        rest = parent;
    }
    String::from_bytes(env, &text)
}
