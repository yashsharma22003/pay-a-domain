//! Ed25519 as DNSSEC encodes it (RFC 8080). The signature covers the message
//! itself, not a digest of it.
use crate::{Crypto, Error};

/// `public_key` is the public key field of a DNSKEY record.
pub fn verify(
    crypto: &impl Crypto,
    public_key: &[u8],
    message: &[u8],
    signature: &[u8],
) -> Result<(), Error> {
    let key = public_key
        .try_into()
        .map_err(|_| Error::InvalidEd25519Key)?;
    let signature = signature.try_into().map_err(|_| Error::SignatureLength)?;
    if crypto.verify_ed25519(key, message, signature) {
        Ok(())
    } else {
        Err(Error::BadSignature)
    }
}
