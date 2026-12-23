extern crate std;

use crate::{Probe, ProbeClient};
use dnssec_host::{Error, SignedSet};
use soroban_sdk::{testutils::Ledger, Bytes, Env, String, Vec};

const CAPTURED_AT: u64 = 1_797_943_814;

/// The recorded cloudflare.com chain without its TXT step.
fn live_chain(env: &Env) -> Vec<SignedSet> {
    let file = include_str!("../../../crates/dnssec/fixtures/live_cloudflare_com_2026-12-22.json");
    let file: serde_json::Value = serde_json::from_str(file).unwrap();
    let bytes = |value: &serde_json::Value| {
        Bytes::from_slice(env, &hex::decode(value.as_str().unwrap()).unwrap())
    };
    let sets = file["sets"].as_array().unwrap()[..5].iter();
    Vec::from_iter(
        env,
        sets.map(|set| SignedSet {
            data: bytes(&set["data"]),
            signature: bytes(&set["signature"]),
        }),
    )
}

#[test]
fn real_chain_reaches_the_domains_keys() {
    let env = Env::default();
    env.ledger().set_timestamp(CAPTURED_AT);
    let probe = ProbeClient::new(&env, &env.register(Probe, ()));
    let chain = live_chain(&env);
    let checked = probe.check(&chain);
    assert_eq!(checked.domain, String::from_str(&env, "cloudflare.com"));
    assert!(checked.expires_at > CAPTURED_AT);

    env.ledger().set_timestamp(checked.expires_at + 1);
    assert_eq!(probe.try_check(&chain), Err(Ok(Error::Expired)));
}
