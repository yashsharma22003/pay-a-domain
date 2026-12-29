use super::fixtures::{ens_2019, fixed, padded_block, sha256, RsaKey};
use crate::{rsa, rsa::test_access, *};
use num_bigint::BigUint;
use std::vec::Vec;

/// Length and value of the exponent, 65537.
const EXPONENT: [u8; 4] = [3, 1, 0, 1];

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
        // A 1024-bit key.
        (xyz, &sets[3], TYPE_DS),
    ] {
        let key = signing_key(&keys.data, &signed.data, rtype);
        let verify = |data: &[u8]| rsa::verify(&key, &sha256(data), &signed.signature);
        assert_eq!(verify(&signed.data), Ok(()), "{}", signed.name);
        let mut tampered = signed.data.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert_eq!(verify(&tampered), Err(Error::BadSignature));
    }
}

// The reference modpow is num-bigint. Extreme values exercise the carries.
fn arithmetic_matches_reference<const L: usize>() {
    let len = 4 * L;
    let one = BigUint::from(1u8);
    let r = &one << (32 * L);
    let top = &r >> 1;
    let e = BigUint::from(65537u32);
    let mut moduli = std::vec![&r - &one, &top + &one];
    let keys = RsaKey::all_sizes();
    let key = keys.iter().find(|key| key.len() == len).unwrap();
    moduli.push(BigUint::from_bytes_be(&key.modulus()));
    let mut seed = [7u8; 32];
    let mut random = || {
        let mut out = Vec::new();
        while out.len() < len {
            seed = sha256(&seed);
            out.extend(seed);
        }
        BigUint::from_bytes_be(&out[..len])
    };
    for _ in 0..20 {
        moduli.push(random() | &top | &one);
    }
    for n in &moduli {
        for s in [BigUint::ZERO, one.clone(), n - &one, random() % n, &r % n] {
            assert_eq!(
                test_access::pow::<L>(&fixed(&s, len), &fixed(n, len)),
                fixed(&s.modpow(&e, n), len)
            );
        }
    }
}

#[test]
fn arithmetic_matches_reference_for_every_size() {
    arithmetic_matches_reference::<32>();
    arithmetic_matches_reference::<40>();
    arithmetic_matches_reference::<48>();
    arithmetic_matches_reference::<64>();
    arithmetic_matches_reference::<80>();
    arithmetic_matches_reference::<96>();
    arithmetic_matches_reference::<128>();
    assert_eq!(RsaKey::all_sizes().len(), 7);
}

// Rule 9: each block is genuinely signed, so only the padding is wrong.
#[test]
fn malformed_padding_is_refused() {
    let digest = sha256(b"data");
    for key in RsaKey::all_sizes() {
        let len = key.len();
        let good = padded_block(&digest, len);
        let verify = |block: &[u8]| rsa::verify(&key.public_key(), &digest, &key.sign_block(block));
        assert_eq!(verify(&good), Ok(()), "{len} bytes");

        // Signing with a large key is slow, so skip most of the plain padding.
        let plain = |at: &usize| len > 256 && !at.is_multiple_of(16) && (4..len - 56).contains(at);
        for at in (0..len).filter(|at| !plain(at)) {
            let mut block = good.clone();
            block[at] ^= 1;
            assert_eq!(verify(&block), Err(Error::BadSignature), "byte {at}");
        }

        // Short padding, with the DigestInfo moved up and junk after the hash.
        let mut block = std::vec![0xaa; len];
        block[..11].copy_from_slice(&good[..11]);
        block[10] = 0;
        block[11..62].copy_from_slice(&good[len - 51..]);
        assert_eq!(verify(&block), Err(Error::BadSignature));

        // Junk before a correct hash at the very end.
        let mut block = std::vec![0xaa; len];
        block[0] = 0;
        block[1] = 1;
        block[len - 32..].copy_from_slice(&digest);
        assert_eq!(verify(&block), Err(Error::BadSignature));
    }
}

// Rule 10: s + n satisfies the same equation as s, so only the range check
// can refuse it.
#[test]
fn signature_not_below_modulus_is_refused() {
    for key in RsaKey::all_sizes() {
        let n = BigUint::from_bytes_be(&key.modulus());
        let limit = BigUint::from(1u8) << (8 * key.len());
        let (data, bigger) = (0u32..)
            .map(|i| i.to_be_bytes())
            .map(|d| (d, BigUint::from_bytes_be(&key.sign(&d)) + &n))
            .find(|(_, s)| *s < limit)
            .unwrap();
        let verify = |signature: &[u8]| rsa::verify(&key.public_key(), &sha256(&data), signature);
        assert_eq!(verify(&key.sign(&data)), Ok(()));
        let bigger = fixed(&bigger, key.len());
        assert_eq!(verify(&bigger), Err(Error::SignatureOutOfRange));
        assert_eq!(verify(&key.modulus()), Err(Error::SignatureOutOfRange));
    }
}

#[test]
fn other_key_shapes_are_refused() {
    let digest = sha256(b"data");
    for key in RsaKey::all_sizes() {
        let signature = key.sign(b"data");
        let good = key.public_key();
        let last = good.len() - 1;
        let refuse = |public_key: &[u8]| {
            assert_eq!(
                rsa::verify(public_key, &digest, &signature),
                Err(Error::UnsupportedRsaKey)
            );
        };
        refuse(&[]);
        refuse(&good[..last]);
        refuse(&[&good[..], &[0]].concat());
        refuse(&[&good[..], &[1; 4]].concat());
        // Exponent 3.
        refuse(&[&[1, 3], &good[4..]].concat());
        let mut even = good.clone();
        even[last] &= 0xfe;
        refuse(&even);
        let mut short = good.clone();
        short[4] &= 0x7f;
        refuse(&short);
        for signature in [&signature[1..], &[&[0], &signature[..]].concat()] {
            let result = rsa::verify(&good, &digest, signature);
            assert_eq!(result, Err(Error::SignatureLength));
        }
    }
}

// Zones do not use keys below 1024 bits. The next sizes up are not in the list.
#[test]
fn other_key_sizes_are_refused() {
    for bits in [512, 768, 992, 1056, 2016, 2080, 4128, 8192] {
        let key = [&EXPONENT[..], &std::vec![0xff; bits / 8]].concat();
        let result = rsa::verify(&key, &[0; 32], &std::vec![1; bits / 8]);
        assert_eq!(result, Err(Error::UnsupportedRsaKey), "{bits} bits");
    }
}
