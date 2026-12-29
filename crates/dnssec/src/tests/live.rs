//! Real chains fetched by the prover, checked against the IANA root key. They
//! end at another TXT name, through the test-only entry point, because no
//! public domain has `_stellar-pay` yet.
use super::fixtures::{saved_sets, TestCrypto};
use crate::{chain::verify_other_txt, *};
use serde_json::Value;
use std::{string::String, vec::Vec};

/// Captured from cloudflare.com on 2026-12-22 at 12:50:14 UTC.
const CAPTURED: &str = include_str!("../../fixtures/live_cloudflare_com_2026-12-22.json");

/// A real domain's payment record, captured on 2026-12-29 at 07:15:56 UTC.
const PAYMENT: &str = include_str!("../../fixtures/live_clabs-ether_online_2026-12-29.json");

struct Live {
    label: String,
    sets: Vec<(Vec<u8>, Vec<u8>)>,
    captured_at: u64,
}

impl Live {
    fn load(text: &str) -> Self {
        let file: Value = serde_json::from_str(text).unwrap();
        let txt_name = file["txtName"].as_str().unwrap();
        Self {
            label: txt_name.split('.').next().unwrap().into(),
            sets: saved_sets(&file)
                .into_iter()
                .map(|s| (s.data, s.signature))
                .collect(),
            captured_at: file["capturedAt"].as_u64().unwrap(),
        }
    }

    fn steps(&self) -> Vec<SignedSet<'_>> {
        self.sets
            .iter()
            .map(|(data, signature)| SignedSet { data, signature })
            .collect()
    }

    /// The proven TXT data and the expiry.
    fn verify(&self, now: u64) -> Result<(Vec<Vec<u8>>, u64), Error> {
        let label = self.label.as_bytes();
        verify_other_txt(&TestCrypto, &[ROOT_KSK_2024], &self.steps(), label, now)
            .map(|(set, expires_at)| (set.records().map(|r| r.data.to_vec()).collect(), expires_at))
    }
}

#[test]
fn captured_com_chain_verifies() {
    let live = Live::load(CAPTURED);
    let (txt, expires_at) = live.verify(live.captured_at).unwrap();
    assert_eq!(txt.len(), 1);
    assert!(txt[0][1..].starts_with(b"v=DMARC1;"));
    // Expiry of the TXT signature, the earliest in this chain.
    assert_eq!(expires_at, 1_798_033_814);
}

#[test]
fn real_payment_record_verifies() {
    let live = Live::load(PAYMENT);
    let proof = |network, now| verify(&TestCrypto, &[ROOT_KSK_2024], &live.steps(), network, now);
    let key = "85b2ff9c4f7ac5cbf6d580f58fa806c7c36b6fb5420f241a5481f73f5cb7079d";
    let payment = Payment::Account(hex::decode(key).unwrap().try_into().unwrap());
    let good = proof(Network::Testnet, live.captured_at).unwrap();
    assert_eq!(good.payment, payment);
    assert_eq!(good.signed_at, 1_798_526_832);
    assert_eq!(good.expires_at, live.captured_at + 7 * 24 * 60 * 60);
    // The signature on the root keys is the first to expire.
    let first_expiry = 1_799_539_200;
    let last = proof(Network::Testnet, first_expiry).unwrap();
    assert_eq!(last.expires_at, first_expiry);
    assert_eq!(
        proof(Network::Testnet, first_expiry + 1).unwrap_err(),
        Error::Expired
    );
    assert_eq!(
        proof(Network::Public, live.captured_at).unwrap_err(),
        Error::NoPayment
    );
}

#[test]
fn captured_chain_is_refused_when_changed() {
    let good = Live::load(CAPTURED);
    for step in 0..6 {
        let mut live = Live::load(CAPTURED);
        live.sets[step].1[63] ^= 1;
        let result = live.verify(good.captured_at);
        assert_eq!(result, Err(Error::BadSignature), "step {step}");
    }
    let mut live = Live::load(CAPTURED);
    *live.sets[5].0.last_mut().unwrap() ^= 1;
    assert_eq!(live.verify(good.captured_at), Err(Error::BadSignature));
    assert_eq!(good.verify(1_798_033_814).map(|_| ()), Ok(()));
    assert_eq!(good.verify(1_798_033_815), Err(Error::Expired));
}

#[test]
fn release_entry_point_refuses_other_txt_names() {
    let live = Live::load(CAPTURED);
    let result = verify(
        &TestCrypto,
        &[ROOT_KSK_2024],
        &live.steps(),
        Network::Testnet,
        live.captured_at,
    );
    assert_eq!(result, Err(Error::WrongOwner));
}

/// Needs the network, so it runs only through scripts/test-live.sh.
#[test]
#[ignore = "needs a freshly fetched chain; run scripts/test-live.sh"]
fn fresh_chain_verifies_now() {
    let path = std::env::var("LIVE_CHAIN").expect("LIVE_CHAIN is not set");
    let live = Live::load(&std::fs::read_to_string(&path).unwrap());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let (txt, expires_at) = live.verify(now).unwrap();
    std::println!(
        "{path}: verified {} TXT record(s), valid until {expires_at}",
        txt.len()
    );
}
