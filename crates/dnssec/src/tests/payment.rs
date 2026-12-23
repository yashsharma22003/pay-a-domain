use crate::{
    payment::parse,
    Error::{self, *},
    Network, Payment,
};
use std::format;

/// The example address in SEP-23, and the key it encodes.
pub const ADDRESS: &str = "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
/// The same 32 bytes as a contract ID.
const CONTRACT: &str = "CA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUWDA";
const KEY: &str = "3f0c34bf93ad0d9971d04ccc90f705511c838aad9734a4a2fb0d7a03fc7fe89a";

pub fn key() -> [u8; 32] {
    hex::decode(KEY).unwrap().try_into().unwrap()
}

#[test]
fn valid_strings() {
    let account = Payment::Account(key());
    for (text, expected) in [
        (
            format!("v=sp1; net=testnet; addr={ADDRESS}"),
            (Network::Testnet, account),
        ),
        (
            format!("v=sp1;addr={ADDRESS};net=public"),
            (Network::Public, account),
        ),
        (
            format!("v=sp1; net=testnet; addr={CONTRACT}"),
            (Network::Testnet, Payment::Contract(key())),
        ),
        (
            "v=sp1; net=testnet; addr=none".into(),
            (Network::Testnet, Payment::Stopped),
        ),
    ] {
        assert_eq!(parse(text.as_bytes()), Ok(expected), "{text}");
    }
}

// Rule 8
#[test]
fn invalid_strings() {
    let changed = ADDRESS.replace("GA7Q", "GA7R");
    // A valid address of a kind that cannot be paid: a pre-authorized transaction.
    let other_kind = "TA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUPUI";
    let cases: [(std::string::String, Error); 16] = [
        ("".into(), InvalidPayment),
        ("v=sp2; net=testnet; addr=none".into(), InvalidPayment),
        ("net=testnet; v=sp1; addr=none".into(), InvalidPayment),
        ("v=sp1; net=testnet".into(), InvalidPayment),
        ("v=sp1; addr=none".into(), InvalidPayment),
        (
            "v=sp1; net=testnet; net=testnet; addr=none".into(),
            InvalidPayment,
        ),
        (
            format!("v=sp1; net=testnet; addr=none; addr={ADDRESS}"),
            InvalidPayment,
        ),
        ("v=sp1; net=testnet; addr=none; memo=1".into(), UnknownField),
        ("v=sp1; net=testnet; addr=none;".into(), UnknownField),
        ("v=sp1; NET=testnet; addr=none".into(), UnknownField),
        ("v=sp1; net=mainnet; addr=none".into(), UnknownNetwork),
        ("v=sp1; net=testnet; addr=".into(), InvalidAddress),
        ("v=sp1; net=testnet; addr=NONE".into(), InvalidAddress),
        (
            format!("v=sp1; net=testnet; addr={changed}"),
            InvalidAddress,
        ),
        (
            format!("v=sp1; net=testnet; addr={other_kind}"),
            InvalidAddress,
        ),
        (
            format!("v=sp1; net=testnet; addr={}", ADDRESS.to_lowercase()),
            InvalidAddress,
        ),
    ];
    for (text, expected) in cases {
        assert_eq!(parse(text.as_bytes()), Err(expected), "{text}");
    }
}
