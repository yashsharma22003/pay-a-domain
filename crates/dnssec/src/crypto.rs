/// Primitives supplied by the environment: a normal Rust library in tests,
/// Stellar's built-in functions in a contract.
pub trait Crypto {
    fn sha256(&self, data: &[u8]) -> [u8; 32];

    /// Checks an ECDSA P-256 signature over the SHA-256 hash of `message`.
    ///
    /// `public_key` is an uncompressed SEC1 point that may not be on the curve;
    /// the implementation must refuse it if so. `signature` is `r || s` with
    /// both in range and `s` already low. An implementation may abort instead
    /// of returning false, as Stellar's does, so callers never try several
    /// keys in turn.
    fn verify_p256(&self, public_key: &[u8; 65], message: &[u8], signature: &[u8; 64]) -> bool;

    /// Checks an Ed25519 signature. It may abort like `verify_p256`.
    fn verify_ed25519(&self, public_key: &[u8; 32], message: &[u8], signature: &[u8; 64]) -> bool;
}
