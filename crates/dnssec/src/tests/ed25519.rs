use super::{
    build::{wire, Set},
    fixtures::TestCrypto,
};
use crate::{ed25519::verify, Error, ALG_ED25519};
use std::{vec, vec::Vec};

/// RFC 8080 section 6.1, first example: the MX record of example.com.
fn rfc8080() -> (Vec<u8>, Vec<u8>, Set) {
    let key = "974d96a22d224bc01adb915091477d44ccd91c9a41a11430010117d52c59240e";
    let signature = concat!(
        "a0bf64ac9ba7ef17c138859c1878bb99a839fe1759aca5b0d798cf1ab1e98d07",
        "9102f4ddb3368f0fe40bb377f1f00e0cddedb799167d56b6e932783072ba8d02"
    );
    let exchange = [vec![0, 10], wire("mail.example.com")].concat();
    let mut set = Set::new("example.com", 15, "example.com", vec![exchange]);
    set.algorithm = ALG_ED25519;
    set.original_ttl = 3600;
    set.records[0].ttl = 3600;
    set.expiration = 1_440_021_600;
    set.inception = 1_438_207_200;
    set.key_tag = 3613;
    let bytes = |text| hex::decode(text).unwrap();
    (bytes(key), bytes(signature), set)
}

#[test]
fn rfc8080_signature_verifies() {
    let (key, signature, mut set) = rfc8080();
    let check = |set: &Set| verify(&TestCrypto, &key, &set.bytes(), &signature);
    assert_eq!(check(&set), Ok(()));
    set.records[0].data[1] = 11;
    assert_eq!(check(&set), Err(Error::BadSignature));
}

#[test]
fn malformed_input_is_refused() {
    let (key, signature, set) = rfc8080();
    let check = |key: &[u8], signature: &[u8]| verify(&TestCrypto, key, &set.bytes(), signature);
    for length in [0, 31, 33] {
        let key = vec![key[0]; length];
        assert_eq!(check(&key, &signature), Err(Error::InvalidEd25519Key));
    }
    for length in [0, 63, 65] {
        let signature = vec![0; length];
        assert_eq!(check(&key, &signature), Err(Error::SignatureLength));
    }
    assert_eq!(check(&[0xff; 32], &signature), Err(Error::BadSignature));
    assert_eq!(check(&key, &[0xff; 64]), Err(Error::BadSignature));
}
