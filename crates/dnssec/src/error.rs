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
    /// The RSA key has an exponent other than 65537, or a size that `rsa` does
    /// not list.
    UnsupportedRsaKey = 20,
    /// The signature has the wrong length for its algorithm.
    SignatureLength = 21,
    /// A signature value is not below the modulus or curve order, or is zero.
    SignatureOutOfRange = 22,
    /// The signature does not match the data and key.
    BadSignature = 23,
    /// The P-256 key is not 64 bytes.
    InvalidP256Key = 24,
    /// The Ed25519 key is not 32 bytes.
    InvalidEd25519Key = 25,

    // Chain
    /// The proof does not have exactly the steps this check needs.
    WrongStepCount = 30,
    /// A set is for a name this step does not allow.
    WrongOwner = 31,
    /// The signer is not the zone that must sign this set.
    WrongSigner = 32,
    /// The signature algorithm is not 8, 13 or 15.
    UnsupportedAlgorithm = 33,
    /// No proven key has the RRSIG's key tag and algorithm.
    KeyNotFound = 34,
    /// Two proven keys fit the RRSIG. Trying both is unsafe where a failed
    /// signature check aborts, so neither is used.
    AmbiguousKey = 35,
    /// The signing key's protocol field is not 3.
    WrongKeyProtocol = 36,
    /// The signing key does not have the zone flag.
    NotZoneKey = 37,
    /// The signing key is marked revoked.
    RevokedKey = 38,
    /// The parent has no SHA-256 DS (or anchor) for the signing key.
    NoTrustedDigest = 39,
    /// The parent's DS (or anchor) digest is for a different key.
    DigestMismatch = 40,

    // Time
    /// The current time does not fit DNSSEC's 32-bit timestamps.
    TimeOutOfRange = 50,
    /// A signature's inception is in the future.
    NotYetValid = 51,
    /// A signature has expired.
    Expired = 52,
    /// The TXT signature is older than the one already accepted.
    OlderThanCurrent = 53,
    /// Same signing time as the accepted TXT, but different content.
    ConflictsWithCurrent = 54,

    // Payment string
    /// Not `v=sp1` followed by one `net` and one `addr` field.
    InvalidPayment = 60,
    UnknownField = 61,
    UnknownNetwork = 62,
    /// Not a valid `G...` or `C...` address, or `none`.
    InvalidAddress = 63,
    /// Two payment strings for one network.
    DuplicatePayment = 64,
    /// No payment string for the requested network.
    NoPayment = 65,
}
