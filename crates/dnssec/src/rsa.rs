//! RSASSA-PKCS1-v1_5 with SHA-256 (RFC 8017 section 8.2.2), for exponent 65537
//! and the key sizes that DNS zones use, from 1024 to 4096 bits.
//!
//! The expected padded block is rebuilt and compared whole. The padding in the
//! signature is never parsed.
use crate::Error;

/// Largest supported modulus, in bytes.
pub(crate) const MAX_BYTES: usize = 512;

/// 32-bit limbs, least significant first. Wasm has no 64x64->128 multiply.
/// `L` is a constant for each key size, which saves the bounds checks.
type Int<const L: usize> = [u32; L];

/// DNSKEY public key field: exponent length, then exponent (RFC 3110).
const EXPONENT: [u8; 4] = [3, 0x01, 0x00, 0x01];

/// The zero byte that ends the padding, then the DER prefix of DigestInfo for
/// SHA-256 (RFC 8017 section 9.2, note 1). Most significant limb first.
const DIGEST_INFO: [u32; 5] = [
    0x0030_3130,
    0x0d06_0960,
    0x8648_0165,
    0x0304_0201,
    0x0500_0420,
];

/// Limbs of a SHA-256 digest.
const DIGEST_LIMBS: usize = 8;

/// Checks `signature` over a SHA-256 `digest`. `public_key` is the public key
/// field of a DNSKEY record.
pub fn verify(public_key: &[u8], digest: &[u8; 32], signature: &[u8]) -> Result<(), Error> {
    let modulus = public_key
        .strip_prefix(&EXPONENT)
        .ok_or(Error::UnsupportedRsaKey)?;
    match modulus.len() * 8 {
        1024 => verify_sized::<32>(modulus, digest, signature),
        1280 => verify_sized::<40>(modulus, digest, signature),
        1536 => verify_sized::<48>(modulus, digest, signature),
        2048 => verify_sized::<64>(modulus, digest, signature),
        2560 => verify_sized::<80>(modulus, digest, signature),
        3072 => verify_sized::<96>(modulus, digest, signature),
        4096 => verify_sized::<128>(modulus, digest, signature),
        _ => Err(Error::UnsupportedRsaKey),
    }
}

/// `modulus` has exactly `L` limbs.
fn verify_sized<const L: usize>(
    modulus: &[u8],
    digest: &[u8; 32],
    signature: &[u8],
) -> Result<(), Error> {
    let n = from_bytes::<L>(modulus);
    // No leading zero bit, and odd as Montgomery reduction requires.
    if n[L - 1] >> 31 == 0 || n[0] & 1 == 0 {
        return Err(Error::UnsupportedRsaKey);
    }
    if signature.len() != modulus.len() {
        return Err(Error::SignatureLength);
    }
    let s = from_bytes::<L>(signature);
    if !less_than(&s, &n) {
        return Err(Error::SignatureOutOfRange);
    }
    if pow_65537(&s, &n) == padded_block(digest) {
        Ok(())
    } else {
        Err(Error::BadSignature)
    }
}

/// `00 01 ff..ff 00 DigestInfo digest`.
fn padded_block<const L: usize>(digest: &[u8; 32]) -> Int<L> {
    let mut block = [u32::MAX; L];
    block[L - 1] = 0x0001_ffff;
    block[..DIGEST_LIMBS].copy_from_slice(&from_bytes::<DIGEST_LIMBS>(digest));
    for (limb, info) in block[DIGEST_LIMBS..]
        .iter_mut()
        .zip(DIGEST_INFO.iter().rev())
    {
        *limb = *info;
    }
    block
}

/// Reads a big-endian number of `4 * L` bytes.
fn from_bytes<const L: usize>(bytes: &[u8]) -> Int<L> {
    let mut out = [0; L];
    for (limb, chunk) in out.iter_mut().zip(bytes.rchunks_exact(4)) {
        *limb = u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
    }
    out
}

fn less_than<const L: usize>(a: &Int<L>, b: &Int<L>) -> bool {
    a.iter().rev().lt(b.iter().rev())
}

/// `a - b` modulo 2^(32 L).
fn wrapping_sub<const L: usize>(a: &Int<L>, b: &Int<L>) -> Int<L> {
    let mut out = [0; L];
    let mut borrow = false;
    for i in 0..L {
        let (d, b1) = a[i].overflowing_sub(b[i]);
        let (d, b2) = d.overflowing_sub(u32::from(borrow));
        out[i] = d;
        borrow = b1 | b2;
    }
    out
}

/// `2a mod n`, for `a < n`.
fn double<const L: usize>(a: &Int<L>, n: &Int<L>) -> Int<L> {
    let mut out = [0; L];
    let mut carry = 0;
    for i in 0..L {
        out[i] = (a[i] << 1) | carry;
        carry = a[i] >> 31;
    }
    if carry != 0 || !less_than(&out, n) {
        out = wrapping_sub(&out, n);
    }
    out
}

/// `-n^-1 mod 2^32` for odd `n`, by Newton iteration.
fn negative_inverse(n: u32) -> u32 {
    // `n` is its own inverse modulo 8; each round doubles the correct bits.
    let mut inverse = n;
    for _ in 0..4 {
        inverse = inverse.wrapping_mul(2u32.wrapping_sub(n.wrapping_mul(inverse)));
    }
    inverse.wrapping_neg()
}

/// Montgomery product `a * b / 2^(32 L) mod n`, for `a, b < n`.
fn mont_mul<const L: usize>(a: &Int<L>, b: &Int<L>, n: &Int<L>, n_inv: u32) -> Int<L> {
    let mut t = [0u32; L];
    let mut top = 0u32;
    for &ai in a {
        // Two carries, so that no intermediate sum exceeds 64 bits.
        let ai = u64::from(ai);
        let first = ai * u64::from(b[0]) + u64::from(t[0]);
        let m = u64::from((first as u32).wrapping_mul(n_inv));
        let mut carry_ab = first >> 32;
        let mut carry_mn = (m * u64::from(n[0]) + u64::from(first as u32)) >> 32;
        for j in 1..L {
            let ab = ai * u64::from(b[j]) + u64::from(t[j]) + carry_ab;
            carry_ab = ab >> 32;
            let mn = m * u64::from(n[j]) + u64::from(ab as u32) + carry_mn;
            carry_mn = mn >> 32;
            t[j - 1] = mn as u32;
        }
        let sum = u64::from(top) + carry_ab + carry_mn;
        t[L - 1] = sum as u32;
        top = (sum >> 32) as u32;
    }
    // The result is below 2n, so one subtraction is enough.
    if top != 0 || !less_than(&t, n) {
        t = wrapping_sub(&t, n);
    }
    t
}

/// `s^65537 mod n`, for `s < n` and `n` odd with its top bit set.
fn pow_65537<const L: usize>(s: &Int<L>, n: &Int<L>) -> Int<L> {
    let n_inv = negative_inverse(n[0]);
    let mul = |a: &Int<L>, b: &Int<L>| mont_mul(a, b, n, n_inv);

    // With R = 2^(32 L): R mod n is R - n. Double it to 2^L R, then each
    // Montgomery squaring doubles the exponent, giving 2^(32 L) R = R^2.
    let mut r2 = wrapping_sub(&[0; L], n);
    for _ in 0..L {
        r2 = double(&r2, n);
    }
    for _ in 0..5 {
        r2 = mul(&r2, &r2);
    }

    let mut x = mul(s, &r2);
    for _ in 0..16 {
        x = mul(&x, &x);
    }
    // x is s^65536 R, so multiplying by plain s also removes R.
    mul(&x, s)
}

#[cfg(test)]
pub(crate) mod test_access {
    use super::*;
    use std::vec::Vec;

    fn to_bytes<const L: usize>(value: &Int<L>) -> Vec<u8> {
        value.iter().rev().flat_map(|l| l.to_be_bytes()).collect()
    }

    pub fn pow<const L: usize>(s: &[u8], n: &[u8]) -> Vec<u8> {
        to_bytes(&pow_65537(&from_bytes::<L>(s), &from_bytes::<L>(n)))
    }
}
