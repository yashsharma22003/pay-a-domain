use num_bigint::BigUint;
use p256::ecdsa::{signature::Verifier, Signature, VerifyingKey};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{string::String, vec::Vec};

pub struct SavedSet {
    pub name: String,
    pub data: Vec<u8>,
    pub signature: Vec<u8>,
}

fn bytes(value: &Value) -> Vec<u8> {
    hex::decode(value.as_str().unwrap()).unwrap()
}

pub fn saved_sets(file: &Value) -> Vec<SavedSet> {
    file["sets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|set| SavedSet {
            name: set["name"].as_str().unwrap().into(),
            data: bytes(&set["data"]),
            signature: bytes(&set["signature"]),
        })
        .collect()
}

pub fn ens_2019() -> Vec<SavedSet> {
    saved_sets(&serde_json::from_str(include_str!("../../fixtures/ens_2019.json")).unwrap())
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

/// A throwaway RSA key. Raw access to the padded block lets tests forge bad
/// padding.
pub struct RsaKey {
    n: BigUint,
    d: BigUint,
}

impl RsaKey {
    /// The 2048-bit key of the synthetic chain.
    pub fn load() -> Self {
        let file = include_str!("../../fixtures/test_rsa_key.json");
        Self::read(&serde_json::from_str(file).unwrap())
    }

    /// One key of each supported size.
    pub fn all_sizes() -> Vec<Self> {
        let file = include_str!("../../fixtures/test_rsa_keys_other_sizes.json");
        let file: Value = serde_json::from_str(file).unwrap();
        let mut keys: Vec<_> = file["keys"]
            .as_array()
            .unwrap()
            .iter()
            .map(Self::read)
            .collect();
        keys.push(Self::load());
        keys
    }

    pub fn with_bits(bits: usize) -> Self {
        let mut keys = Self::all_sizes().into_iter();
        keys.find(|key| 8 * key.len() == bits).unwrap()
    }

    fn read(key: &Value) -> Self {
        Self {
            n: BigUint::from_bytes_be(&bytes(&key["n"])),
            d: BigUint::from_bytes_be(&bytes(&key["d"])),
        }
    }

    /// Length of the modulus, and so of a signature, in bytes.
    pub fn len(&self) -> usize {
        self.n.bits() as usize / 8
    }

    pub fn modulus(&self) -> Vec<u8> {
        fixed(&self.n, self.len())
    }

    /// DNSKEY public key field.
    pub fn public_key(&self) -> Vec<u8> {
        [&[3, 1, 0, 1][..], &self.modulus()].concat()
    }

    pub fn sign_block(&self, block: &[u8]) -> Vec<u8> {
        fixed(
            &BigUint::from_bytes_be(block).modpow(&self.d, &self.n),
            self.len(),
        )
    }

    pub fn sign(&self, data: &[u8]) -> Vec<u8> {
        self.sign_block(&padded_block(&sha256(data), self.len()))
    }
}

/// RFC 8017 section 9.2, built from bytes, unlike the code under test.
pub fn padded_block(digest: &[u8; 32], len: usize) -> Vec<u8> {
    let info = hex::decode("3031300d060960864801650304020105000420").unwrap();
    let padding = std::vec![0xff; len - 3 - info.len() - digest.len()];
    [&[0, 1], &padding[..], &[0], &info, digest].concat()
}

/// Big-endian, filled up to `len` bytes.
pub fn fixed(value: &BigUint, len: usize) -> Vec<u8> {
    let bytes = value.to_bytes_be();
    let mut out = std::vec![0; len - bytes.len()];
    out.extend(bytes);
    out
}

/// Verifies as Stellar does: P-256 refuses high `s`, and Ed25519 is strict.
pub struct TestCrypto;

impl crate::Crypto for TestCrypto {
    fn sha256(&self, data: &[u8]) -> [u8; 32] {
        sha256(data)
    }

    fn verify_p256(&self, public_key: &[u8; 65], message: &[u8], signature: &[u8; 64]) -> bool {
        let Ok(key) = VerifyingKey::from_sec1_bytes(public_key) else {
            return false;
        };
        let Ok(signature) = Signature::from_slice(signature) else {
            return false;
        };
        signature.normalize_s() == signature && key.verify(message, &signature).is_ok()
    }

    fn verify_ed25519(&self, public_key: &[u8; 32], message: &[u8], signature: &[u8; 64]) -> bool {
        ed25519_dalek::VerifyingKey::from_bytes(public_key)
            .is_ok_and(|key| key.verify_strict(message, &signature.into()).is_ok())
    }
}
