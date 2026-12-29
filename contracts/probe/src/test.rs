extern crate std;

use crate::{Probe, ProbeClient};
use dnssec_host::{Error, SignedSet};
use serde_json::Value;
use soroban_sdk::{testutils::Ledger, Address, Bytes, Env, String, Vec};

const CAPTURED_AT: u64 = 1_797_943_814;

fn proof<'a>(env: &Env, sets: impl Iterator<Item = &'a Value>) -> Vec<SignedSet> {
    let bytes =
        |value: &Value| Bytes::from_slice(env, &hex::decode(value.as_str().unwrap()).unwrap());
    Vec::from_iter(
        env,
        sets.map(|set| SignedSet {
            data: bytes(&set["data"]),
            signature: bytes(&set["signature"]),
        }),
    )
}

/// The recorded cloudflare.com chain without its TXT step.
fn live_chain(env: &Env) -> Vec<SignedSet> {
    let file = include_str!("../../../crates/dnssec/fixtures/live_cloudflare_com_2026-12-22.json");
    let file: Value = serde_json::from_str(file).unwrap();
    proof(env, file["sets"].as_array().unwrap()[..5].iter())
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

/// Checks real domains with RSA-2560, RSA-4096 and Ed25519 keys, and returns
/// the most instructions that one of them takes.
fn check_less_common_keys(register: impl Fn(&Env) -> Address) -> i64 {
    let file = include_str!("../../../crates/dnssec/fixtures/real_domains_2026-12-29.json");
    let file: Value = serde_json::from_str(file).unwrap();
    let mut most = 0;
    for (domain, steps) in file["chains"].as_object().unwrap() {
        let env = Env::default();
        env.ledger()
            .set_timestamp(file["capturedAt"].as_u64().unwrap());
        let probe = ProbeClient::new(&env, &register(&env));
        let steps = steps.as_array().unwrap().iter();
        let sets = steps.map(|i| &file["sets"][i.as_u64().unwrap() as usize]);
        let checked = probe.check(&proof(&env, sets));
        assert_eq!(checked.domain, String::from_str(&env, domain));
        let used = env.cost_estimate().resources().instructions;
        std::println!("{domain}: {used} instructions");
        most = most.max(used);
    }
    most
}

#[test]
fn less_common_keys_are_accepted() {
    check_less_common_keys(|env| env.register(Probe, ()));
}

/// Runs the contract build itself: `make budget`.
#[test]
#[ignore = "needs PROBE_WASM"]
fn largest_proof_fits_the_budget() {
    let wasm = std::fs::read(std::env::var("PROBE_WASM").unwrap()).unwrap();
    let most = check_less_common_keys(|env| env.register(wasm.as_slice(), ()));
    // What one transaction may use is 400 million.
    assert!(most < 300_000_000);
}
