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

/// Signs with the throwaway RSA key. Raw access to the padded block lets tests
/// forge bad padding.
pub struct RsaKey {
    n: BigUint,
    d: BigUint,
}

impl RsaKey {
    pub fn load() -> Self {
        let file: Value =
            serde_json::from_str(include_str!("../../fixtures/test_rsa_key.json")).unwrap();
        Self {
            n: BigUint::from_bytes_be(&bytes(&file["n"])),
            d: BigUint::from_bytes_be(&bytes(&file["d"])),
        }
    }

    pub fn modulus(&self) -> [u8; 256] {
        fixed(&self.n)
    }

    /// DNSKEY public key field.
    pub fn public_key(&self) -> Vec<u8> {
        [&[3, 1, 0, 1][..], &self.modulus()].concat()
    }

    pub fn sign_block(&self, block: &[u8; 256]) -> [u8; 256] {
        fixed(&BigUint::from_bytes_be(block).modpow(&self.d, &self.n))
    }

    pub fn sign(&self, data: &[u8]) -> [u8; 256] {
        self.sign_block(&crate::rsa::test_access::block(&sha256(data)))
    }
}

pub fn fixed(value: &BigUint) -> [u8; 256] {
    let bytes = value.to_bytes_be();
    let mut out = [0; 256];
    out[256 - bytes.len()..].copy_from_slice(&bytes);
    out
}

/// Verifies with the `p256` crate, but refuses high `s` as Stellar does.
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
}
