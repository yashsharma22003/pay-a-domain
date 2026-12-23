extern crate std;

use crate::{Anchor, Binding, Network, Proven, Registry, RegistryClient};
use dnssec_host::{Error, SignedSet};
use soroban_sdk::{
    address_payload::AddressPayload,
    testutils::{storage::Persistent, Events, Ledger},
    vec, Address, Bytes, BytesN, Env, Event, String, Vec,
};
use std::format;
use testchain::Request;

const NOW: u64 = 1_800_000_000;
const HOUR: u64 = 60 * 60;
const DAY: u64 = 24 * HOUR;
const WEEK: u64 = 7 * DAY;

// Two accounts, from the public keys [1; 32] and [2; 32].
const FIRST: u8 = 1;
const SECOND: u8 = 2;

struct Setup {
    env: Env,
    registry: RegistryClient<'static>,
}

impl Setup {
    fn new() -> Self {
        Self::on(Network::Testnet)
    }

    fn on(network: Network) -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        let id = env.register(Registry, (test_anchors(&env), network));
        let registry = RegistryClient::new(&env, &id);
        Self { env, registry }
    }

    fn at(&self, now: u64) {
        self.env.ledger().set_timestamp(now);
    }

    fn account(&self, seed: u8) -> Address {
        let key = BytesN::from_array(&self.env, &[seed; 32]);
        Address::from_payload(&self.env, AddressPayload::AccountIdPublicKeyEd25519(key))
    }

    /// A chain for acme.test, valid for 30 days from `signed_at`.
    fn pays(&self, seed: u8, signed_at: u64) -> Vec<SignedSet> {
        self.pays_until(seed, signed_at, signed_at + 30 * DAY)
    }

    fn pays_until(&self, seed: u8, signed_at: u64, expires_at: u64) -> Vec<SignedSet> {
        let address = self.account(seed).to_string();
        self.chain("acme.test", &format!("{address}"), signed_at, expires_at)
    }

    fn stopped(&self, signed_at: u64) -> Vec<SignedSet> {
        self.chain("acme.test", "none", signed_at, signed_at + 30 * DAY)
    }

    fn chain(&self, zone: &str, address: &str, from: u64, until: u64) -> Vec<SignedSet> {
        let sets = testchain::sign(&Request {
            zone: zone.into(),
            payment: format!("v=sp1; net=testnet; addr={address}"),
            signed_at: from as u32,
            expires_at: until as u32,
        });
        let host = |bytes: &[u8]| Bytes::from_slice(&self.env, bytes);
        Vec::from_iter(
            &self.env,
            sets.iter().map(|set| SignedSet {
                data: host(&set.data),
                signature: host(&set.signature),
            }),
        )
    }

    fn acme(&self) -> Option<Binding> {
        self.registry.resolve(&self.text("acme.test"))
    }

    fn text(&self, text: &str) -> String {
        String::from_str(&self.env, text)
    }

    fn refusal(&self, chain: &Vec<SignedSet>) -> Error {
        self.registry.try_prove(chain).unwrap_err().unwrap()
    }
}

fn anchor(env: &Env, anchor: dnssec::Anchor) -> Anchor {
    Anchor {
        algorithm: anchor.algorithm.into(),
        digest: BytesN::from_array(env, &anchor.digest),
        key_tag: anchor.key_tag.into(),
    }
}

fn test_anchors(env: &Env) -> Vec<Anchor> {
    vec![env, anchor(env, testchain::anchor())]
}

#[test]
fn proof_is_stored_and_resolved() {
    let t = Setup::new();
    assert_eq!(t.acme(), None);
    let binding = t.registry.prove(&t.pays(FIRST, NOW - HOUR)).unwrap();
    let proven = Proven {
        domain: t.text("acme.test"),
        address: Some(t.account(FIRST)),
        expires_at: NOW + WEEK,
        since: NOW,
        signed_at: NOW - HOUR,
    };
    let events = t.env.events().all();
    assert_eq!(
        events.events(),
        [proven.to_xdr(&t.env, &t.registry.address)]
    );
    assert_eq!(
        binding,
        Binding {
            address: t.account(FIRST),
            expires_at: NOW + WEEK,
            since: NOW,
            signed_at: NOW - HOUR,
        }
    );
    assert_eq!(t.acme(), Some(binding));
}

#[test]
fn domains_are_separate() {
    let t = Setup::new();
    let other = format!("{}", t.account(SECOND).to_string());
    t.registry.prove(&t.pays(FIRST, NOW - HOUR));
    let lookalike = t.chain("acme-pay.test", &other, NOW - HOUR, NOW + DAY);
    t.registry.prove(&lookalike);
    assert_eq!(t.acme().unwrap().address, t.account(FIRST));
    let found = t.registry.resolve(&t.text("acme-pay.test")).unwrap();
    assert_eq!(found.address, t.account(SECOND));
    for name in [
        "test",
        "_stellar-pay.acme.test",
        "ACME.test",
        "acme.test.",
        "",
    ] {
        assert_eq!(t.registry.resolve(&t.text(name)), None, "{name}");
    }
}

// Rule 13
#[test]
fn binding_expires() {
    let t = Setup::new();
    t.registry
        .prove(&t.pays_until(FIRST, NOW - HOUR, NOW + DAY));
    t.at(NOW + DAY);
    assert!(t.acme().is_some());
    t.at(NOW + DAY + 1);
    assert_eq!(t.acme(), None);
    // The proof itself is stale too.
    let stale = t.pays_until(FIRST, NOW - HOUR, NOW + DAY);
    assert_eq!(t.refusal(&stale), Error::Expired);

    // Long signatures are cut to seven days.
    t.registry.prove(&t.pays_until(FIRST, NOW, NOW + 365 * DAY));
    t.at(NOW + DAY + 1 + WEEK);
    assert!(t.acme().is_some());
    t.at(NOW + DAY + 1 + WEEK + 1);
    assert_eq!(t.acme(), None);
}

// Rule 14
#[test]
fn older_record_never_replaces_a_newer_one() {
    let t = Setup::new();
    let old = t.pays(FIRST, NOW - 2 * HOUR);
    t.registry.prove(&old);
    t.registry.prove(&t.pays(SECOND, NOW - HOUR));
    assert_eq!(t.refusal(&old), Error::OlderThanCurrent);
    assert_eq!(t.acme().unwrap().address, t.account(SECOND));

    // Still refused once the newer binding has expired.
    t.at(NOW + WEEK + DAY);
    assert_eq!(t.acme(), None);
    assert_eq!(t.refusal(&old), Error::OlderThanCurrent);
    assert_eq!(t.acme(), None);
}

#[test]
fn same_signing_time_cannot_change_the_address() {
    let t = Setup::new();
    t.registry.prove(&t.pays(FIRST, NOW - HOUR));
    let error = t.refusal(&t.pays(SECOND, NOW - HOUR));
    assert_eq!(error, Error::ConflictsWithCurrent);
    let error = t.refusal(&t.stopped(NOW - HOUR));
    assert_eq!(error, Error::ConflictsWithCurrent);
    assert!(t.acme().is_some());
}

#[test]
fn none_stops_payment_at_once_and_blocks_replay() {
    let t = Setup::new();
    let before = t.pays(FIRST, NOW - 2 * HOUR);
    t.registry.prove(&before);
    assert_eq!(t.registry.prove(&t.stopped(NOW - HOUR)), None);
    assert_eq!(t.acme(), None);
    assert_eq!(t.refusal(&before), Error::OlderThanCurrent);
    t.at(NOW + 8 * DAY);
    assert_eq!(t.refusal(&before), Error::OlderThanCurrent);

    // Publishing the same address again starts a new waiting period.
    let again = t.registry.prove(&t.pays(FIRST, NOW)).unwrap();
    assert_eq!(again.since, NOW + 8 * DAY);
}

#[test]
fn since_changes_only_with_the_address() {
    let t = Setup::new();
    t.registry.prove(&t.pays(FIRST, NOW - HOUR));
    // Expired for a while, then proven again with a fresh signature.
    let later = NOW + 20 * DAY;
    t.at(later);
    assert_eq!(t.acme(), None);
    let renewed = t.registry.prove(&t.pays(FIRST, later - HOUR)).unwrap();
    assert_eq!((renewed.since, renewed.signed_at), (NOW, later - HOUR));

    t.at(later + HOUR);
    let changed = t.registry.prove(&t.pays(SECOND, later)).unwrap();
    assert_eq!(changed.since, later + HOUR);
}

#[test]
fn shorter_proof_does_not_cut_a_binding_short() {
    let t = Setup::new();
    t.registry.prove(&t.pays(FIRST, NOW - HOUR));
    let short = t.pays_until(FIRST, NOW - HOUR, NOW + 1);
    let binding = t.registry.prove(&short).unwrap();
    assert_eq!(binding.expires_at, NOW + WEEK);
    // A new address does not inherit the old one's expiry.
    let other = t.pays_until(SECOND, NOW, NOW + HOUR);
    assert_eq!(t.registry.prove(&other).unwrap().expires_at, NOW + HOUR);
}

#[test]
fn only_the_configured_root_is_trusted() {
    let t = Setup::new();
    let chain = t.pays(FIRST, NOW - HOUR);
    let root = |anchors: Vec<Anchor>| {
        let id = t.env.register(Registry, (anchors, Network::Testnet));
        RegistryClient::new(&t.env, &id)
    };
    // The deployment for real domains refuses the test root.
    let real = root(vec![&t.env, anchor(&t.env, dnssec::ROOT_KSK_2024)]);
    assert_eq!(real.try_prove(&chain), Err(Ok(Error::NoTrustedDigest)));
    // Several anchors may be trusted during a root key rollover.
    let mut both = test_anchors(&t.env);
    both.push_front(anchor(&t.env, dnssec::ROOT_KSK_2024));
    let rollover = root(both.clone());
    assert_eq!(rollover.anchors(), both);
    assert!(rollover.prove(&chain).is_some());
}

#[test]
fn only_the_configured_network_is_read() {
    let t = Setup::on(Network::Public);
    assert_eq!(t.registry.network(), Network::Public);
    let error = t.refusal(&t.pays(FIRST, NOW - HOUR));
    assert_eq!(error, Error::NoPayment);
}

#[test]
#[should_panic(expected = "no anchors")]
fn empty_anchors_are_refused() {
    let env = Env::default();
    env.register(Registry, (Vec::<Anchor>::new(&env), Network::Testnet));
}

#[test]
fn bad_proofs_store_nothing() {
    let t = Setup::new();
    let good = t.pays(FIRST, NOW - HOUR);

    let mut short = good.clone();
    short.pop_back();
    assert_eq!(t.refusal(&short), Error::WrongStepCount);
    assert_eq!(t.refusal(&Vec::new(&t.env)), Error::WrongStepCount);

    for step in 0..6 {
        let mut bad = good.clone();
        let mut set = bad.get(step).unwrap();
        let byte = set.signature.get(40).unwrap();
        set.signature.set(40, byte ^ 1);
        bad.set(step, set);
        // RSA steps give our error. For P-256 the host aborts the call.
        let refused = t.registry.try_prove(&bad).unwrap_err();
        let expected = if step < 2 {
            Some(Error::BadSignature)
        } else {
            None
        };
        assert_eq!(refused.ok(), expected, "step {step}");
    }
    assert_eq!(t.acme(), None);
}

#[test]
fn stored_record_outlives_the_binding() {
    let t = Setup::new();
    t.registry.prove(&t.pays(FIRST, NOW - HOUR));
    let key = super::Key::Domain(t.text("acme.test"));
    let ledgers = t.env.as_contract(&t.registry.address, || {
        t.env.storage().persistent().get_ttl(&key)
    });
    assert_eq!(ledgers, super::RENEW_TO);
}

/// Runs the contract build itself: `make budget`.
#[test]
#[ignore = "needs REGISTRY_WASM"]
fn proof_fits_the_budget() {
    let t = Setup::new();
    let wasm = std::fs::read(std::env::var("REGISTRY_WASM").unwrap()).unwrap();
    let args = (test_anchors(&t.env), Network::Testnet);
    let id = t.env.register(wasm.as_slice(), args);
    let registry = RegistryClient::new(&t.env, &id);
    registry.prove(&t.pays(FIRST, NOW - HOUR));
    let used = t.env.cost_estimate().resources();
    std::println!("{used:?}");
    // Half of what one transaction may use.
    assert!(used.instructions < 200_000_000);
}
