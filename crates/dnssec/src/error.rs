/// Why a proof was refused. Each variant has one meaning, so tests can check
/// that a bad input fails for the intended reason.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    // Parsing
    /// A length runs past the end of the input.
    Truncated = 1,
    /// Bytes remain after the last field.
    TrailingBytes = 2,
    /// A name uses a compression pointer or a reserved label type.
    CompressedName = 3,
    /// A name contains an uppercase letter.
    UppercaseName = 4,
    /// A name is over 255 bytes or uses characters outside `a-z 0-9 - _`.
    InvalidName = 5,
    /// The RRSIG label count differs from the owner name (a wildcard).
    LabelCount = 6,
    /// The set has no records.
    EmptySet = 7,
    /// Records in one set have different owner names.
    MixedNames = 8,
    /// A record or RRSIG has a type other than the one this step requires.
    UnexpectedType = 9,
    /// A record's class is not IN.
    UnexpectedClass = 10,
    /// A record's TTL is not the RRSIG original TTL.
    TtlMismatch = 11,
    /// Records are not strictly ascending, or one is repeated.
    NotCanonicalOrder = 12,
    /// DNSKEY, DS or TXT data has an impossible shape.
    InvalidRecord = 13,

    // Signatures
    /// The RSA key is not 2048 bits with exponent 65537.
    UnsupportedRsaKey = 20,
    /// The signature has the wrong length for its algorithm.
    SignatureLength = 21,
    /// A signature value is not below the modulus or curve order, or is zero.
    SignatureOutOfRange = 22,
    /// The signature does not match the data and key.
    BadSignature = 23,
    /// The P-256 key is not 64 bytes.
    InvalidP256Key = 24,
}
