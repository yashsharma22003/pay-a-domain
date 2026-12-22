//! ECDSA P-256 with SHA-256 as DNSSEC encodes it (RFC 6605).
use crate::{Crypto, Error};

/// Order of the P-256 group.
const ORDER: [u8; 32] = [
    0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xbc, 0xe6, 0xfa, 0xad, 0xa7, 0x17, 0x9e, 0x84, 0xf3, 0xb9, 0xca, 0xc2, 0xfc, 0x63, 0x25, 0x51,
];

/// Half of `ORDER`, rounded down: the largest low `s`.
const HALF_ORDER: [u8; 32] = [
    0x7f, 0xff, 0xff, 0xff, 0x80, 0x00, 0x00, 0x00, 0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xde, 0x73, 0x7d, 0x56, 0xd3, 0x8b, 0xcf, 0x42, 0x79, 0xdc, 0xe5, 0x61, 0x7e, 0x31, 0x92, 0xa8,
];

/// `public_key` is the public key field of a DNSKEY record: `x || y`.
pub fn verify(
    crypto: &impl Crypto,
    public_key: &[u8],
    message: &[u8],
    signature: &[u8],
) -> Result<(), Error> {
    let point: &[u8; 64] = public_key.try_into().map_err(|_| Error::InvalidP256Key)?;
    let signature: &[u8; 64] = signature.try_into().map_err(|_| Error::SignatureLength)?;

    let mut key = [4; 65];
    key[1..].copy_from_slice(point);
    if crypto.verify_p256(&key, message, &to_low_s(signature)?) {
        Ok(())
    } else {
        Err(Error::BadSignature)
    }
}

/// Replaces a high `s` with `order - s`, which is equally valid. DNS signers
/// may produce either form, but Stellar accepts only the low one.
fn to_low_s(signature: &[u8; 64]) -> Result<[u8; 64], Error> {
    let (r, s) = signature.split_at(32);
    // Byte arrays of equal length compare as big-endian integers.
    let in_range = |v: &[u8]| v.iter().any(|b| *b != 0) && v < &ORDER[..];
    if !in_range(r) || !in_range(s) {
        return Err(Error::SignatureOutOfRange);
    }
    let mut out = *signature;
    if s > &HALF_ORDER[..] {
        let mut borrow = false;
        for i in (0..32).rev() {
            let (d, b1) = ORDER[i].overflowing_sub(s[i]);
            let (d, b2) = d.overflowing_sub(u8::from(borrow));
            out[32 + i] = d;
            borrow = b1 | b2;
        }
    }
    Ok(out)
}
