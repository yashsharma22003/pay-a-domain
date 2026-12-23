//! Real chains from the DNS root to 51 signed domains, recorded on 2026-12-23.
//! Our verifier must agree with a second one on every domain it supports.
use crate::reference::{zone_keys, TestCrypto};
use dnssec::{verify_zone_keys, Error, SignedSet, ROOT_KSK_2024};
use serde_json::Value;

#[test]
fn agrees_with_a_standard_library_on_real_domains() {
    let file = include_str!("../../fixtures/real_domains_2026-12-23.json");
    let file: Value = serde_json::from_str(file).unwrap();
    let now = file["capturedAt"].as_u64().unwrap();
    let bytes = |value: &Value| hex::decode(value.as_str().unwrap()).unwrap();
    let sets: Vec<_> = file["sets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|set| (bytes(&set["data"]), bytes(&set["signature"])))
        .collect();

    let (mut accepted, mut unsupported) = (0, 0);
    for (domain, steps) in file["chains"].as_object().unwrap() {
        let steps = steps.as_array().unwrap().iter();
        let steps: Vec<_> = steps
            .map(|i| &sets[i.as_u64().unwrap() as usize])
            .map(|(data, signature)| SignedSet { data, signature })
            .collect();

        let reference = zone_keys(&ROOT_KSK_2024, &steps, now as u32);
        let reference = reference.unwrap_or_else(|| panic!("{domain}: reference refused"));
        assert_eq!(reference.to_ascii(), format!("{domain}."));

        match verify_zone_keys(&TestCrypto, &[ROOT_KSK_2024], &steps, now) {
            Ok(zone) => {
                assert_eq!(zone.name.label_count(), 2);
                accepted += 1;
            }
            // Correctly signed, but the TLD uses a smaller RSA key.
            Err(Error::UnsupportedRsaKey) => unsupported += 1,
            Err(error) => panic!("{domain}: {error:?}"),
        }
    }
    println!("{accepted} accepted by both, {unsupported} use an unsupported RSA key");
    assert_eq!((accepted, unsupported), (34, 17));
}
