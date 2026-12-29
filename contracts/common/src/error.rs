use soroban_sdk::contracterror;

/// Copies the verifier's errors into a contract error enum with the same names
/// and numbers. The match has no fallback, so a new verifier error does not
/// compile until it is added here.
macro_rules! mirror_errors {
    ($($name:ident = $code:tt,)*) => {
        /// Why a proof was refused. See `dnssec::Error` for each meaning.
        #[contracterror]
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        #[repr(u32)]
        pub enum Error {
            $($name = $code,)*
        }

        impl From<dnssec::Error> for Error {
            fn from(error: dnssec::Error) -> Self {
                match error {
                    $(dnssec::Error::$name => Self::$name,)*
                }
            }
        }

        $(const _: () = assert!(dnssec::Error::$name as u32 == $code);)*
    };
}

mirror_errors! {
    Truncated = 1,
    TrailingBytes = 2,
    CompressedName = 3,
    UppercaseName = 4,
    InvalidName = 5,
    LabelCount = 6,
    EmptySet = 7,
    MixedNames = 8,
    UnexpectedType = 9,
    UnexpectedClass = 10,
    TtlMismatch = 11,
    NotCanonicalOrder = 12,
    InvalidRecord = 13,
    UnsupportedRsaKey = 20,
    SignatureLength = 21,
    SignatureOutOfRange = 22,
    BadSignature = 23,
    InvalidP256Key = 24,
    InvalidEd25519Key = 25,
    WrongStepCount = 30,
    WrongOwner = 31,
    WrongSigner = 32,
    UnsupportedAlgorithm = 33,
    KeyNotFound = 34,
    AmbiguousKey = 35,
    WrongKeyProtocol = 36,
    NotZoneKey = 37,
    RevokedKey = 38,
    NoTrustedDigest = 39,
    DigestMismatch = 40,
    TimeOutOfRange = 50,
    NotYetValid = 51,
    Expired = 52,
    OlderThanCurrent = 53,
    ConflictsWithCurrent = 54,
    InvalidPayment = 60,
    UnknownField = 61,
    UnknownNetwork = 62,
    InvalidAddress = 63,
    DuplicatePayment = 64,
    NoPayment = 65,
}
