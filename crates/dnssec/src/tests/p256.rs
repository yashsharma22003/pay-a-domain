use super::{
    build::{wire, Set},
    fixtures::TestCrypto,
};
use crate::{p256::verify, Crypto, Error};
use ::p256::ecdsa::{signature::Signer, Signature, SigningKey};
use std::{vec, vec::Vec};

fn signing_key() -> (SigningKey, Vec<u8>) {
    let key = SigningKey::from_slice(&[0x42; 32]).unwrap();
    let point = key.verifying_key().to_sec1_point(false).as_bytes()[1..].to_vec();
    (key, point)
}

/// `order - s`, computed independently of the code under test.
pub fn flip_s(signature: &[u8]) -> Vec<u8> {
    use num_bigint::BigUint;
    let order = BigUint::parse_bytes(
        b"ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551",
        16,
    )
    .unwrap();
    let s = (order - BigUint::from_bytes_be(&signature[32..])).to_bytes_be();
    let mut out = signature[..32].to_vec();
    out.resize(64 - s.len(), 0);
    out.extend(s);
    out
}

// RFC 6605 section 6.1: published A record for www.example.net.
#[test]
fn rfc6605_signature_verifies() {
    let key = hex::decode(concat!(
        "1a88c88615d437fbb8bf9e1942a1929f28562706ae6c2bd399e7b1bfb6d1e9e7",
        "5b92b4aa42917ae1c61b701ef035c3fe7be3009cbafe5a2f71316c902dcf0d00"
    ))
    .unwrap();
    let signature = hex::decode(concat!(
        "ab1eb02d8aa687e97da0229337aa8873e6f0eb26be289f28333d183f5d3b7a95",
        "c0c869adfb748daee3c5286eed6682c12e5533186baced9c26c167a9ebae950b"
    ))
    .unwrap();
    let mut set = Set::new(
        "www.example.net",
        1,
        "example.net",
        vec![vec![192, 0, 2, 1]],
    );
    set.original_ttl = 3600;
    set.records[0].ttl = 3600;
    set.expiration = 1_284_026_679;
    set.inception = 1_281_607_479;
    set.key_tag = 55648;
    assert_eq!(set.signer, wire("example.net"));
    let message = set.bytes();
    assert_eq!(verify(&TestCrypto, &key, &message, &signature), Ok(()));
    set.records[0].data[3] = 2;
    assert_eq!(
        verify(&TestCrypto, &key, &set.bytes(), &signature),
        Err(Error::BadSignature)
    );
}

// Rule 11: both forms verify, although the verifier itself refuses high `s`.
#[test]
fn high_s_is_converted() {
    let (key, point) = signing_key();
    let sec1: [u8; 65] = [&[4], &point[..]].concat().try_into().unwrap();
    for i in 0..32u8 {
        let signature: Signature = key.sign(&[i]);
        let low = signature.normalize_s().to_bytes().to_vec();
        let high = flip_s(&low);
        assert!(!TestCrypto.verify_p256(&sec1, &[i], high[..].try_into().unwrap()));
        assert_eq!(verify(&TestCrypto, &point, &[i], &low), Ok(()));
        assert_eq!(verify(&TestCrypto, &point, &[i], &high), Ok(()));
        assert_eq!(
            verify(&TestCrypto, &point, &[i, 0], &high),
            Err(Error::BadSignature)
        );
    }
}

#[test]
fn malformed_input_is_refused() {
    let (key, point) = signing_key();
    let signature: Signature = key.sign(b"data");
    let good = signature.to_bytes().to_vec();
    let check = |point: &[u8], signature: &[u8]| verify(&TestCrypto, point, b"data", signature);
    assert_eq!(check(&point, &good), Ok(()));
    assert_eq!(check(&point[..63], &good), Err(Error::InvalidP256Key));
    assert_eq!(check(&point, &good[..63]), Err(Error::SignatureLength));
    // Not a point on the curve.
    assert_eq!(check(&[1; 64], &good), Err(Error::BadSignature));
    for half in [0..32, 32..64] {
        for value in [[0; 32], [0xff; 32]] {
            let mut bad = good.clone();
            bad[half.clone()].copy_from_slice(&value);
            assert_eq!(check(&point, &bad), Err(Error::SignatureOutOfRange));
        }
    }
}
