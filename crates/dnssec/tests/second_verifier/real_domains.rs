//! Real chains from the DNS root to the keys of signed domains. Our verifier
//! must agree with a second one on every domain.
use crate::reference::{zone_keys, TestCrypto};
use dnssec::{verify_zone_keys, SignedSet, ROOT_KSK_2024};
use serde_json::Value;

/// Checks every chain in a file and returns how many there are.
fn agrees_on(file: &str) -> usize {
    let file: Value = serde_json::from_str(file).unwrap();
    let now = file["capturedAt"].as_u64().unwrap();
    let bytes = |value: &Value| hex::decode(value.as_str().unwrap()).unwrap();
    let sets: Vec<_> = file["sets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|set| (bytes(&set["data"]), bytes(&set["signature"])))
        .collect();

    let chains = file["chains"].as_object().unwrap();
    for (domain, steps) in chains {
        let steps = steps.as_array().unwrap().iter();
        let steps: Vec<_> = steps
            .map(|i| &sets[i.as_u64().unwrap() as usize])
            .map(|(data, signature)| SignedSet { data, signature })
            .collect();

        let reference = zone_keys(&ROOT_KSK_2024, &steps, now as u32);
        let reference = reference.unwrap_or_else(|| panic!("{domain}: reference refused"));
        assert_eq!(reference.to_ascii(), format!("{domain}."));

        let zone = verify_zone_keys(&TestCrypto, &[ROOT_KSK_2024], &steps, now)
            .unwrap_or_else(|error| panic!("{domain}: {error:?}"));
        assert_eq!(zone.name.label_count(), 2);
    }
    println!("{} domains accepted by both", chains.len());
    chains.len()
}

#[test]
fn agrees_with_a_standard_library_on_real_domains() {
    let file = include_str!("../../fixtures/real_domains_2026-12-23.json");
    assert_eq!(agrees_on(file), 51);
}

// RSA with 2560 and 4096 bits, and Ed25519.
#[test]
fn agrees_on_the_less_common_key_types() {
    let file = include_str!("../../fixtures/real_domains_2026-12-29.json");
    assert_eq!(agrees_on(file), 6);
}
