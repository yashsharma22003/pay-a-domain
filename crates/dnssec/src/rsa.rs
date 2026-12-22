//! RSASSA-PKCS1-v1_5 with SHA-256 (RFC 8017 section 8.2.2), 2048-bit keys and
//! exponent 65537 only.
//!
//! The expected padded block is rebuilt and all 256 bytes are compared. The
//! padding in the signature is never parsed.
use crate::Error;

const BYTES: usize = 256;
/// 32-bit limbs, least significant first. Wasm has no 64x64->128 multiply.
const LIMBS: usize = 64;
type Int = [u32; LIMBS];

/// DNSKEY public key field: exponent length, then exponent (RFC 3110).
const EXPONENT: [u8; 4] = [3, 0x01, 0x00, 0x01];

/// DER prefix of DigestInfo for SHA-256 (RFC 8017 section 9.2, note 1).
const DIGEST_INFO: [u8; 19] = [
    0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05,
    0x00, 0x04, 0x20,
];

/// Checks `signature` over a SHA-256 `digest`. `public_key` is the public key
/// field of a DNSKEY record.
pub fn verify(public_key: &[u8], digest: &[u8; 32], signature: &[u8]) -> Result<(), Error> {
    let modulus = public_key
        .strip_prefix(&EXPONENT)
        .and_then(|m| <&[u8; BYTES]>::try_from(m).ok())
        .ok_or(Error::UnsupportedRsaKey)?;
    // Exactly 2048 bits, and odd as Montgomery reduction requires.
    if modulus[0] & 0x80 == 0 || modulus[BYTES - 1] & 1 == 0 {
        return Err(Error::UnsupportedRsaKey);
    }
    let signature: &[u8; BYTES] = signature.try_into().map_err(|_| Error::SignatureLength)?;

    let n = from_bytes(modulus);
    let s = from_bytes(signature);
    if !less_than(&s, &n) {
        return Err(Error::SignatureOutOfRange);
    }
    if to_bytes(&pow_65537(&s, &n)) == padded_block(digest) {
        Ok(())
    } else {
        Err(Error::BadSignature)
    }
}

/// `00 01 ff..ff 00 DigestInfo digest`.
fn padded_block(digest: &[u8; 32]) -> [u8; BYTES] {
    const HASH_AT: usize = BYTES - 32;
    const INFO_AT: usize = HASH_AT - DIGEST_INFO.len();
    let mut block = [0xff; BYTES];
    block[0] = 0;
    block[1] = 1;
    block[INFO_AT - 1] = 0;
    block[INFO_AT..HASH_AT].copy_from_slice(&DIGEST_INFO);
    block[HASH_AT..].copy_from_slice(digest);
    block
}

fn from_bytes(bytes: &[u8; BYTES]) -> Int {
    let mut out = [0; LIMBS];
    for (limb, chunk) in out.iter_mut().zip(bytes.rchunks_exact(4)) {
        *limb = u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
    }
    out
}

fn to_bytes(value: &Int) -> [u8; BYTES] {
    let mut out = [0; BYTES];
    for (limb, chunk) in value.iter().zip(out.rchunks_exact_mut(4)) {
        chunk.copy_from_slice(&limb.to_be_bytes());
    }
    out
}

fn less_than(a: &Int, b: &Int) -> bool {
    a.iter().rev().lt(b.iter().rev())
}

/// `a - b` modulo 2^2048.
fn wrapping_sub(a: &Int, b: &Int) -> Int {
    let mut out = [0; LIMBS];
    let mut borrow = false;
    for i in 0..LIMBS {
        let (d, b1) = a[i].overflowing_sub(b[i]);
        let (d, b2) = d.overflowing_sub(u32::from(borrow));
        out[i] = d;
        borrow = b1 | b2;
    }
    out
}

/// `2a mod n`, for `a < n`.
fn double(a: &Int, n: &Int) -> Int {
    let mut out = [0; LIMBS];
    let mut carry = 0;
    for i in 0..LIMBS {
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

/// Montgomery product `a * b / 2^2048 mod n`, for `a, b < n`.
fn mont_mul(a: &Int, b: &Int, n: &Int, n_inv: u32) -> Int {
    let mut t = [0u32; LIMBS];
    let mut top = 0u32;
    for &ai in a {
        // Two carries, so that no intermediate sum exceeds 64 bits.
        let ai = u64::from(ai);
        let first = ai * u64::from(b[0]) + u64::from(t[0]);
        let m = u64::from((first as u32).wrapping_mul(n_inv));
        let mut carry_ab = first >> 32;
        let mut carry_mn = (m * u64::from(n[0]) + u64::from(first as u32)) >> 32;
        for j in 1..LIMBS {
            let ab = ai * u64::from(b[j]) + u64::from(t[j]) + carry_ab;
            carry_ab = ab >> 32;
            let mn = m * u64::from(n[j]) + u64::from(ab as u32) + carry_mn;
            carry_mn = mn >> 32;
            t[j - 1] = mn as u32;
        }
        let sum = u64::from(top) + carry_ab + carry_mn;
        t[LIMBS - 1] = sum as u32;
        top = (sum >> 32) as u32;
    }
    // The result is below 2n, so one subtraction is enough.
    if top != 0 || !less_than(&t, n) {
        t = wrapping_sub(&t, n);
    }
    t
}

/// `s^65537 mod n`, for `s < n` and `n` odd with its top bit set.
fn pow_65537(s: &Int, n: &Int) -> Int {
    let n_inv = negative_inverse(n[0]);
    let mul = |a: &Int, b: &Int| mont_mul(a, b, n, n_inv);

    // With R = 2^2048: R mod n is R - n. Double it to 2^64 R, then each
    // Montgomery squaring doubles the exponent, giving 2^2048 R = R^2.
    let mut r2 = wrapping_sub(&[0; LIMBS], n);
    for _ in 0..64 {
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

    pub fn pow(s: &[u8; BYTES], n: &[u8; BYTES]) -> [u8; BYTES] {
        to_bytes(&pow_65537(&from_bytes(s), &from_bytes(n)))
    }

    pub fn block(digest: &[u8; 32]) -> [u8; BYTES] {
        padded_block(digest)
    }
}
