use super::fixtures::{ens_2019, fixed, sha256, RsaKey};
use crate::{rsa, rsa::test_access, *};
use num_bigint::BigUint;
use std::vec::Vec;

/// The key in `keys` whose tag the RRSIG of `signed` names.
fn signing_key(keys: &[u8], signed: &[u8], rtype: u16) -> Vec<u8> {
    let tag = RrSet::parse(signed, rtype).unwrap().rrsig.key_tag;
    let keys = RrSet::parse(keys, TYPE_DNSKEY).unwrap();
    let key = keys
        .records()
        .map(|r| DnsKey::parse(r.data).unwrap())
        .find(|k| k.key_tag() == tag)
        .unwrap();
    key.public_key.to_vec()
}

#[test]
fn real_2019_signatures_verify() {
    let sets = ens_2019();
    let (root, ds, xyz) = (&sets[0], &sets[1], &sets[2]);
    for (keys, signed, rtype) in [
        (root, root, TYPE_DNSKEY),
        (root, ds, TYPE_DS),
        (xyz, xyz, TYPE_DNSKEY),
    ] {
        let key = signing_key(&keys.data, &signed.data, rtype);
        let verify = |data: &[u8]| rsa::verify(&key, &sha256(data), &signed.signature);
        assert_eq!(verify(&signed.data), Ok(()), "{}", signed.name);
        let mut tampered = signed.data.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert_eq!(verify(&tampered), Err(Error::BadSignature));
    }
    // The same chain continues with a smaller key, which is not supported.
    let key = signing_key(&xyz.data, &sets[3].data, TYPE_DS);
    assert_eq!(
        rsa::verify(&key, &[0; 32], &sets[3].signature),
        Err(Error::UnsupportedRsaKey)
    );
}

// The reference modpow is num-bigint. Extreme values exercise the carries.
#[test]
fn arithmetic_matches_reference() {
    let one = BigUint::from(1u8);
    let r = &one << 2048;
    let e = BigUint::from(65537u32);
    let mut moduli = std::vec![
        BigUint::from_bytes_be(&RsaKey::load().modulus()),
        &r - &one,
        (&one << 2047) + &one,
    ];
    let mut seed = [7u8; 32];
    let mut random = || {
        let mut out = Vec::new();
        for _ in 0..8 {
            seed = sha256(&seed);
            out.extend(seed);
        }
        BigUint::from_bytes_be(&out)
    };
    for _ in 0..20 {
        moduli.push(random() | (&one << 2047) | &one);
    }
    for n in &moduli {
        for s in [BigUint::ZERO, one.clone(), n - &one, random() % n, &r % n] {
            assert_eq!(
                test_access::pow(&fixed(&s), &fixed(n)),
                fixed(&s.modpow(&e, n))
            );
        }
    }
}

// Rule 9: each block is genuinely signed, so only the padding is wrong.
#[test]
fn malformed_padding_is_refused() {
    let key = RsaKey::load();
    let digest = sha256(b"data");
    let good = test_access::block(&digest);
    let verify =
        |block: &[u8; 256]| rsa::verify(&key.public_key(), &digest, &key.sign_block(block));
    assert_eq!(verify(&good), Ok(()));

    for at in 0..256 {
        let mut block = good;
        block[at] ^= 1;
        assert_eq!(verify(&block), Err(Error::BadSignature), "byte {at}");
    }

    // Short padding, with the DigestInfo moved up and junk after the hash.
    let mut block = [0xaa; 256];
    block[..11].copy_from_slice(&good[..11]);
    block[10] = 0;
    block[11..62].copy_from_slice(&good[205..]);
    assert_eq!(verify(&block), Err(Error::BadSignature));

    // Junk before a correct hash at the very end.
    let mut block = [0xaa; 256];
    block[0] = 0;
    block[1] = 1;
    block[224..].copy_from_slice(&digest);
    assert_eq!(verify(&block), Err(Error::BadSignature));
}

// Rule 10: s + n satisfies the same equation as s, so only the range check
// can refuse it.
#[test]
fn signature_not_below_modulus_is_refused() {
    let key = RsaKey::load();
    let n = BigUint::from_bytes_be(&key.modulus());
    let limit = BigUint::from(1u8) << 2048;
    let (data, bigger) = (0u32..)
        .map(|i| i.to_be_bytes())
        .map(|d| (d, BigUint::from_bytes_be(&key.sign(&d)) + &n))
        .find(|(_, s)| *s < limit)
        .unwrap();
    let digest = sha256(&data);
    assert_eq!(
        rsa::verify(&key.public_key(), &digest, &key.sign(&data)),
        Ok(())
    );
    assert_eq!(
        rsa::verify(&key.public_key(), &digest, &fixed(&bigger)),
        Err(Error::SignatureOutOfRange)
    );
    assert_eq!(
        rsa::verify(&key.public_key(), &digest, &key.modulus()),
        Err(Error::SignatureOutOfRange)
    );
}

#[test]
fn other_key_shapes_are_refused() {
    let key = RsaKey::load();
    let digest = sha256(b"data");
    let signature = key.sign(b"data");
    let good = key.public_key();
    let refuse = |public_key: &[u8]| {
        assert_eq!(
            rsa::verify(public_key, &digest, &signature),
            Err(Error::UnsupportedRsaKey)
        );
    };
    refuse(&[]);
    refuse(&good[..259]);
    refuse(&[&good[..], &[0]].concat());
    // Exponent 3.
    refuse(&[&[1, 3], &good[4..]].concat());
    let mut even = good.clone();
    even[259] &= 0xfe;
    refuse(&even);
    let mut short = good.clone();
    short[4] &= 0x7f;
    refuse(&short);
    assert_eq!(
        rsa::verify(&good, &digest, &signature[..255]),
        Err(Error::SignatureLength)
    );
}
