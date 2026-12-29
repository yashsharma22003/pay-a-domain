//! A synthetic root -> com -> acme.com chain. Tests change it before it is
//! signed, so a bad chain carries good signatures and only the rule under test
//! can refuse it.
use super::{
    build::{txt, wire, Set},
    fixtures::{ens_2019, padded_block, sha256, RsaKey, TestCrypto},
    payment::{key as account_key, ADDRESS},
};
use crate::*;
use ::p256::ecdsa::{signature::Signer, Signature, SigningKey};
use std::{format, string::String, vec, vec::Vec};

const NOW: u64 = 1_800_000_000;
const DAY: u32 = 24 * 60 * 60;
const INCEPTION: u32 = NOW as u32 - DAY;
const EXPIRATION: u32 = NOW as u32 + 30 * DAY;

#[derive(Clone)]
struct Key {
    flags: u16,
    protocol: u8,
    secret: Secret,
}

#[derive(Clone)]
enum Secret {
    /// The RSA test key with this many bits.
    Rsa(usize),
    P256(SigningKey),
    Ed25519(ed25519_dalek::SigningKey),
}

impl Key {
    fn new(flags: u16, secret: Secret) -> Self {
        Self {
            flags,
            protocol: 3,
            secret,
        }
    }

    fn rsa(flags: u16) -> Self {
        Self::new(flags, Secret::Rsa(2048))
    }

    fn p256(flags: u16, seed: u8) -> Self {
        let secret = SigningKey::from_slice(&[seed; 32]).unwrap();
        Self::new(flags, Secret::P256(secret))
    }

    fn ed25519(flags: u16, seed: u8) -> Self {
        let secret = ed25519_dalek::SigningKey::from_bytes(&[seed; 32]);
        Self::new(flags, Secret::Ed25519(secret))
    }

    fn algorithm(&self) -> u8 {
        match self.secret {
            Secret::Rsa(_) => ALG_RSA_SHA256,
            Secret::P256(_) => ALG_P256_SHA256,
            Secret::Ed25519(_) => ALG_ED25519,
        }
    }

    fn data(&self) -> Vec<u8> {
        let mut out = self.flags.to_be_bytes().to_vec();
        out.extend([self.protocol, self.algorithm()]);
        match &self.secret {
            Secret::Rsa(bits) => out.extend(RsaKey::with_bits(*bits).public_key()),
            Secret::P256(key) => {
                out.extend(&key.verifying_key().to_sec1_point(false).as_bytes()[1..]);
            }
            Secret::Ed25519(key) => out.extend(key.verifying_key().as_bytes()),
        }
        out
    }

    fn tag(&self) -> u16 {
        DnsKey::parse(&self.data()).unwrap().key_tag()
    }

    fn digest(&self, zone: &str) -> [u8; 32] {
        sha256(&[wire(zone), self.data()].concat())
    }

    fn ds(&self, zone: &str) -> Vec<u8> {
        let mut out = self.tag().to_be_bytes().to_vec();
        out.extend([self.algorithm(), DIGEST_SHA256]);
        out.extend(self.digest(zone));
        out
    }

    fn sign(&self, data: &[u8]) -> Vec<u8> {
        match &self.secret {
            Secret::Rsa(bits) => RsaKey::with_bits(*bits).sign(data),
            Secret::P256(key) => {
                let signature: Signature = key.sign(data);
                signature.to_bytes().to_vec()
            }
            Secret::Ed25519(key) => ed25519_dalek::Signer::sign(key, data).to_bytes().to_vec(),
        }
    }
}

// Steps, in order.
const ROOT_KEYS: usize = 0;
const COM_DS: usize = 1;
const COM_KEYS: usize = 2;
const ZONE_DS: usize = 3;
const ZONE_KEYS: usize = 4;
const TXT: usize = 5;

/// Key-signing and zone-signing key of each zone.
#[derive(Clone)]
struct Keys {
    root: [Key; 2],
    com: [Key; 2],
    zone: [Key; 2],
}

impl Keys {
    fn new() -> Self {
        Self {
            root: [Key::rsa(257), Key::rsa(256)],
            com: [Key::p256(257, 1), Key::p256(256, 2)],
            zone: [Key::p256(257, 3), Key::p256(256, 4)],
        }
    }

    fn signers(&self) -> [Key; 6] {
        let [root_ksk, root_zsk] = self.root.clone();
        let [com_ksk, com_zsk] = self.com.clone();
        let [zone_ksk, zone_zsk] = self.zone.clone();
        [root_ksk, root_zsk, com_ksk, com_zsk, zone_ksk, zone_zsk]
    }

    fn chain(&self) -> Chain {
        self.chain_for("acme.com")
    }

    /// A chain that is consistent throughout for `zone`, signed by com.
    fn chain_for(&self, zone: &str) -> Chain {
        let data = |keys: &[Key; 2]| keys.iter().map(Key::data).collect::<Vec<_>>();
        let payment = format!("v=sp1; net=testnet; addr={ADDRESS}");
        let mut sets = vec![
            Set::new("", TYPE_DNSKEY, "", data(&self.root)),
            Set::new("com", TYPE_DS, "", vec![self.com[0].ds("com")]),
            Set::new("com", TYPE_DNSKEY, "com", data(&self.com)),
            Set::new(zone, TYPE_DS, "com", vec![self.zone[0].ds(zone)]),
            Set::new(zone, TYPE_DNSKEY, zone, data(&self.zone)),
            Set::new(
                &format!("_stellar-pay.{zone}"),
                TYPE_TXT,
                zone,
                vec![txt(&payment)],
            ),
        ];
        let signers = self.signers().to_vec();
        for (set, key) in sets.iter_mut().zip(&signers) {
            set.key_tag = key.tag();
            set.algorithm = key.algorithm();
            set.inception = INCEPTION;
            set.expiration = EXPIRATION;
        }
        let anchor = Anchor {
            key_tag: self.root[0].tag(),
            algorithm: self.root[0].algorithm(),
            digest: self.root[0].digest(""),
        };
        Chain {
            sets,
            signers,
            anchor,
        }
    }
}

struct Chain {
    sets: Vec<Set>,
    signers: Vec<Key>,
    anchor: Anchor,
}

#[derive(Debug, PartialEq)]
struct Accepted {
    zone: Vec<u8>,
    payment: Payment,
    signed_at: u64,
    expires_at: u64,
}

impl Chain {
    fn signed(&self) -> Vec<(Vec<u8>, Vec<u8>)> {
        self.sets
            .iter()
            .zip(&self.signers)
            .map(|(set, key)| (set.bytes(), key.sign(&set.bytes())))
            .collect()
    }

    fn verify_at(&self, now: u64) -> Result<Accepted, Error> {
        run(&self.signed(), &self.anchor, now)
    }

    fn verify(&self) -> Result<Accepted, Error> {
        self.verify_at(NOW)
    }
}

fn run(signed: &[(Vec<u8>, Vec<u8>)], anchor: &Anchor, now: u64) -> Result<Accepted, Error> {
    let steps: Vec<_> = signed
        .iter()
        .map(|(data, signature)| SignedSet { data, signature })
        .collect();
    let proof = verify(&TestCrypto, &[*anchor], &steps, Network::Testnet, now)?;
    Ok(Accepted {
        zone: proof.zone.as_bytes().to_vec(),
        payment: proof.payment,
        signed_at: proof.signed_at,
        expires_at: proof.expires_at,
    })
}

fn chain() -> Chain {
    Keys::new().chain()
}

/// Applies one change to a good chain, signs it and returns the refusal.
fn refusal(change: impl FnOnce(&mut Chain)) -> Error {
    let mut chain = chain();
    change(&mut chain);
    chain.verify().unwrap_err()
}

fn with_texts(texts: &[&str]) -> Chain {
    let mut chain = chain();
    let mut template = chain.sets[TXT].records[0].clone();
    let mut data: Vec<_> = texts.iter().map(|t| txt(t)).collect();
    data.sort();
    chain.sets[TXT].records = data
        .into_iter()
        .map(|data| {
            template.data = data;
            template.clone()
        })
        .collect();
    chain
}

#[test]
fn good_chain_is_accepted() {
    assert_eq!(
        chain().verify(),
        Ok(Accepted {
            zone: wire("acme.com"),
            payment: Payment::Account(account_key()),
            signed_at: u64::from(INCEPTION),
            expires_at: NOW + MAX_BINDING_SECONDS,
        })
    );
}

// Every kind of key works in every zone, for keys and for records.
#[test]
fn every_supported_key_is_accepted_in_every_zone() {
    let rsa = [1024, 1280, 1536, 2048, 2560, 3072, 4096].map(Secret::Rsa);
    let secrets = rsa
        .into_iter()
        .chain([Key::p256(0, 9).secret, Key::ed25519(0, 9).secret]);
    for secret in secrets {
        let pair = [257, 256].map(|flags| Key::new(flags, secret.clone()));
        for zone in 0..3 {
            let mut keys = Keys::new();
            *[&mut keys.root, &mut keys.com, &mut keys.zone][zone] = pair.clone();
            let chain = keys.chain();
            let kind = (pair[0].algorithm(), pair[0].data().len());
            assert!(chain.verify().is_ok(), "{kind:?}");
            // The first step that the zone's own keys sign.
            let mut signed = chain.signed();
            signed[2 * zone].1[40] ^= 1;
            let result = run(&signed, &chain.anchor, NOW);
            assert_eq!(result, Err(Error::BadSignature), "{kind:?}");
        }
    }
}

// The real 2019 chain passes the root and xyz steps, then a step signed by a
// 1024-bit key. It ends at a 512-bit key, which is too weak to accept.
#[test]
fn real_2019_chain_verifies_down_to_an_unsupported_key() {
    // KSK-2017, from root-anchors.xml.
    let digest = hex::decode("e06d44b80b8f1d39a95c0b0d7c65d08458e880409bbc683457104237c7f8ec8d");
    let ksk_2017 = Anchor {
        key_tag: 20326,
        algorithm: ALG_RSA_SHA256,
        digest: digest.unwrap().try_into().unwrap(),
    };
    let signed: Vec<_> = ens_2019()
        .into_iter()
        .map(|s| (s.data, s.signature))
        .collect();
    let at = 1_552_658_805;
    assert_eq!(run(&signed, &ksk_2017, at), Err(Error::UnsupportedRsaKey));
    // Breaking a supported step stops it earlier, so that step ran.
    for step in [COM_KEYS, ZONE_DS] {
        let mut broken = signed.clone();
        broken[step].1[127] ^= 1;
        assert_eq!(run(&broken, &ksk_2017, at), Err(Error::BadSignature));
    }
    assert_eq!(
        run(&signed, &ROOT_KSK_2024, at),
        Err(Error::NoTrustedDigest)
    );
}

// Rule 1
#[test]
fn rule_1_keys_must_be_proven_by_the_step_before() {
    // An attacker's own zone keys, correctly self-signed.
    let mut keys = Keys::new();
    keys.zone = [Key::p256(257, 13), Key::p256(256, 14)];
    let attacker = keys.chain();
    let mut mixed = chain();
    for step in [ZONE_KEYS, TXT] {
        mixed.sets[step] = attacker.sets[step].clone();
        mixed.signers[step] = attacker.signers[step].clone();
    }
    assert_eq!(mixed.verify(), Err(Error::NoTrustedDigest));

    // Only the TXT is signed by a key outside the zone's proven set.
    let mut mixed = chain();
    mixed.sets[TXT] = attacker.sets[TXT].clone();
    mixed.signers[TXT] = attacker.signers[TXT].clone();
    assert_eq!(mixed.verify(), Err(Error::KeyNotFound));

    // The same, but claiming the tag of a proven key.
    let error = refusal(|c| c.signers[TXT] = Key::p256(256, 14));
    assert_eq!(error, Error::BadSignature);

    // The parent vouches for a different key with the same tag.
    let error = refusal(|c| *c.sets[ZONE_DS].records[0].data.last_mut().unwrap() ^= 1);
    assert_eq!(error, Error::DigestMismatch);

    // A different root.
    let error = refusal(|c| c.anchor.digest[0] ^= 1);
    assert_eq!(error, Error::DigestMismatch);
    let error = refusal(|c| c.anchor.key_tag ^= 1);
    assert_eq!(error, Error::NoTrustedDigest);
}

#[test]
fn every_signature_is_checked() {
    let good = chain();
    for step in 0..6 {
        let mut signed = good.signed();
        signed[step].1[40] ^= 1;
        let result = run(&signed, &good.anchor, NOW);
        assert_eq!(result, Err(Error::BadSignature), "step {step}");
    }
}

#[test]
fn sha1_ds_is_not_trusted() {
    let error = refusal(|c| {
        let ds = &mut c.sets[ZONE_DS].records[0].data;
        ds[3] = 1;
        ds.truncate(4 + 20);
    });
    assert_eq!(error, Error::NoTrustedDigest);
}

#[test]
fn ds_algorithm_must_match_the_key() {
    let error = refusal(|c| c.sets[ZONE_DS].records[0].data[2] = ALG_RSA_SHA256);
    assert_eq!(error, Error::NoTrustedDigest);
}

// Rule 2
#[test]
fn rule_2_signer_must_be_the_owning_zone() {
    for (step, signer) in [
        (ROOT_KEYS, "com"),
        (COM_DS, "com"),
        (COM_KEYS, ""),
        (ZONE_DS, "acme.com"),
        (ZONE_KEYS, "com"),
        (TXT, "com"),
    ] {
        let error = refusal(|c| c.sets[step].signer = wire(signer));
        assert_eq!(error, Error::WrongSigner, "step {step}");
    }
}

// Rule 2: com vouches for a zone that is not directly below it. Every later
// step agrees on that zone, so only the parent check can refuse it.
#[test]
fn rule_2_ds_must_come_from_the_parent() {
    assert!(Keys::new().chain_for("other.com").verify().is_ok());
    for zone in ["acme.org", "a.acme.com", "org", "com"] {
        let result = Keys::new().chain_for(zone).verify();
        assert_eq!(result, Err(Error::WrongOwner), "{zone}");
    }
}

// Rule 3
#[test]
fn rule_3_key_tag_and_algorithm_must_match() {
    assert_eq!(refusal(|c| c.sets[TXT].key_tag ^= 1), Error::KeyNotFound);
    let error = refusal(|c| c.sets[TXT].algorithm = ALG_RSA_SHA256);
    assert_eq!(error, Error::KeyNotFound);
    let error = refusal(|c| c.sets[TXT].algorithm = ALG_ED25519);
    assert_eq!(error, Error::KeyNotFound);
    for algorithm in [5, 7, 10, 14, 16] {
        let error = refusal(|c| c.sets[TXT].algorithm = algorithm);
        assert_eq!(error, Error::UnsupportedAlgorithm, "{algorithm}");
    }
}

// Rule 3: DS records, anchors and tags are rebuilt to fit each bad key, so
// nothing else about the chain is wrong.
#[test]
fn rule_3_unusable_keys_are_refused() {
    type Change = fn(&mut Key);
    let cases: [(Change, Error); 3] = [
        (|k| k.protocol = 2, Error::WrongKeyProtocol),
        (|k| k.flags &= !0x0100, Error::NotZoneKey),
        (|k| k.flags |= 0x0080, Error::RevokedKey),
    ];
    for (change, expected) in cases {
        for i in 0..2 {
            let mut keys = Keys::new();
            change(&mut keys.root[i]);
            assert_eq!(keys.chain().verify(), Err(expected), "root key {i}");
            let mut keys = Keys::new();
            change(&mut keys.com[i]);
            assert_eq!(keys.chain().verify(), Err(expected), "com key {i}");
            let mut keys = Keys::new();
            change(&mut keys.zone[i]);
            assert_eq!(keys.chain().verify(), Err(expected), "zone key {i}");
        }
    }
}

// Rule 3: swapping two 16-bit words leaves the key tag unchanged.
#[test]
fn rule_3_ambiguous_key_tag_is_refused() {
    let error = refusal(|c| {
        let mut decoy = c.sets[ZONE_KEYS].records[0].clone();
        decoy.data = Keys::new().zone[1].data();
        let tag = DnsKey::parse(&decoy.data).unwrap().key_tag();
        decoy.data[4..8].rotate_left(2);
        assert_eq!(DnsKey::parse(&decoy.data).unwrap().key_tag(), tag);
        c.sets[ZONE_KEYS].records.push(decoy);
        c.sets[ZONE_KEYS]
            .records
            .sort_by(|a, b| a.data.cmp(&b.data));
    });
    assert_eq!(error, Error::AmbiguousKey);
}

// Rule 4
#[test]
fn rule_4_order_and_types_are_fixed() {
    let good = chain();
    let signed = good.signed();
    let check = |steps: &[(Vec<u8>, Vec<u8>)]| run(steps, &good.anchor, NOW).unwrap_err();
    assert_eq!(check(&signed[..5]), Error::WrongStepCount);
    assert_eq!(check(&[]), Error::WrongStepCount);
    let mut extra = signed.clone();
    extra.push(signed[5].clone());
    assert_eq!(check(&extra), Error::WrongStepCount);
    for i in 0..5 {
        let mut swapped = signed.clone();
        swapped.swap(i, i + 1);
        assert_eq!(check(&swapped), Error::UnexpectedType, "swap {i}");
    }
    // Right types, wrong zone: the com keys again in place of acme.com's.
    let mut repeated = signed.clone();
    repeated[ZONE_KEYS] = signed[COM_KEYS].clone();
    assert_eq!(check(&repeated), Error::WrongOwner);
}

// Rule 4
#[test]
fn rule_4_txt_name_is_exact() {
    for name in [
        "acme.com",
        "_dmarc.acme.com",
        "_stellar-pay2.acme.com",
        "a._stellar-pay.acme.com",
        "_stellar-pay.www.acme.com",
        "_stellar-pay.other.com",
    ] {
        let error = refusal(|c| {
            c.sets[TXT].records[0].name = wire(name);
            c.sets[TXT].labels = name.split('.').count() as u8;
        });
        assert_eq!(error, Error::WrongOwner, "{name}");
    }
}

// Rules 5 to 7 are covered field by field in parsing.rs. These show that the
// chain applies them at every step.
#[test]
fn rules_5_to_7_apply_at_every_step() {
    let good = chain();
    for step in 0..6 {
        let mut signed = good.signed();
        signed[step].0.pop();
        let result = run(&signed, &good.anchor, NOW);
        assert_eq!(result, Err(Error::Truncated), "step {step}");

        let error = refusal(|c| c.sets[step].labels += 1);
        assert_eq!(error, Error::LabelCount, "step {step}");

        let error = refusal(|c| {
            let mut other = c.sets[step].records[0].clone();
            other.name = wire("other");
            c.sets[step].records.push(other);
        });
        assert_eq!(error, Error::MixedNames, "step {step}");
    }
    let error = refusal(|c| {
        c.sets[TXT].records[0].name = wire("_Stellar-Pay.acme.com");
    });
    assert_eq!(error, Error::UppercaseName);
}

// Rule 8
#[test]
fn rule_8_one_payment_string_per_network() {
    let account = format!("v=sp1; net=testnet; addr={ADDRESS}");
    let stopped = "v=sp1; net=testnet; addr=none";
    let public = "v=sp1; net=public; addr=none";

    let accepted = with_texts(&[&account, public]).verify().unwrap();
    assert_eq!(accepted.payment, Payment::Account(account_key()));
    let accepted = with_texts(&[stopped]).verify().unwrap();
    assert_eq!(accepted.payment, Payment::Stopped);

    let refused = |texts: &[&str]| with_texts(texts).verify().unwrap_err();
    assert_eq!(refused(&[&account, stopped]), Error::DuplicatePayment);
    assert_eq!(refused(&[public]), Error::NoPayment);
    let extra = format!("{account}; memo=1");
    assert_eq!(refused(&[&extra]), Error::UnknownField);
    assert_eq!(refused(&[&account, "hello"]), Error::InvalidPayment);

    let mut split = chain();
    split.sets[TXT].records[0].data.extend(txt("more"));
    assert_eq!(split.verify(), Err(Error::TrailingBytes));
}

// Rules 9 to 11 are tested directly in rsa.rs and p256.rs. These show the
// chain uses those checks.
#[test]
fn rules_9_to_11_apply_in_the_chain() {
    let good = chain();
    let mut signed = good.signed();
    signed[ROOT_KEYS].1 = RsaKey::load().modulus();
    let result = run(&signed, &good.anchor, NOW);
    assert_eq!(result, Err(Error::SignatureOutOfRange));

    // Correct hash, but one padding byte differs.
    let mut signed = good.signed();
    let mut block = padded_block(&sha256(&signed[ROOT_KEYS].0), 256);
    block[100] = 0xfe;
    signed[ROOT_KEYS].1 = RsaKey::load().sign_block(&block);
    assert_eq!(run(&signed, &good.anchor, NOW), Err(Error::BadSignature));

    let mut signed = good.signed();
    for step in [COM_KEYS, ZONE_DS, ZONE_KEYS, TXT] {
        let flipped = super::p256::flip_s(&signed[step].1);
        signed[step].1 = flipped;
        assert!(run(&signed, &good.anchor, NOW).is_ok(), "step {step}");
    }
}

// Rule 12
#[test]
fn rule_12_every_signature_must_be_current() {
    let now = NOW as u32;
    for step in 0..6 {
        let error = refusal(|c| c.sets[step].inception = now + 1);
        assert_eq!(error, Error::NotYetValid, "step {step}");
        let error = refusal(|c| c.sets[step].expiration = now - 1);
        assert_eq!(error, Error::Expired, "step {step}");
        // Both ends are inclusive.
        let mut edge = chain();
        edge.sets[step].inception = now;
        edge.sets[step].expiration = now;
        assert_eq!(edge.verify().unwrap().expires_at, NOW);
    }
    let late = u64::from(u32::MAX) + 1;
    assert_eq!(chain().verify_at(late), Err(Error::TimeOutOfRange));
}

// Rule 13
#[test]
fn rule_13_binding_expires_with_the_chain_or_after_7_days() {
    for step in 0..6 {
        let mut chain = chain();
        chain.sets[step].expiration = NOW as u32 + DAY;
        let expires_at = chain.verify().unwrap().expires_at;
        assert_eq!(expires_at, NOW + u64::from(DAY), "step {step}");
    }
    let mut long = chain();
    for set in &mut long.sets {
        set.expiration = NOW as u32 + 15 * 365 * DAY;
    }
    let expires_at = long.verify().unwrap().expires_at;
    assert_eq!(expires_at, NOW + 7 * u64::from(DAY));
}

// Rule 14
#[test]
fn rule_14_older_records_cannot_replace_newer_ones() {
    let proof = |signed_at, payment| Proof {
        zone: Name::ROOT,
        payment,
        signed_at,
        expires_at: NOW,
    };
    let old = Payment::Account([1; 32]);
    let new = Payment::Account([2; 32]);
    assert_eq!(check_replacement(100, &old, &proof(101, new)), Ok(()));
    assert_eq!(
        check_replacement(100, &old, &proof(101, Payment::Stopped)),
        Ok(())
    );
    assert_eq!(check_replacement(100, &old, &proof(100, old)), Ok(()));
    for payment in [old, new] {
        let result = check_replacement(100, &old, &proof(99, payment));
        assert_eq!(result, Err(Error::OlderThanCurrent));
    }
    for payment in [new, Payment::Stopped] {
        let result = check_replacement(100, &old, &proof(100, payment));
        assert_eq!(result, Err(Error::ConflictsWithCurrent));
    }
}

#[test]
fn test_only_txt_name_checks_everything_else() {
    let mut other = chain();
    let name = String::from("_dmarc.acme.com");
    other.sets[TXT].records[0].name = wire(&name);
    assert_eq!(other.verify(), Err(Error::WrongOwner));
    let signed = other.signed();
    let steps: Vec<_> = signed
        .iter()
        .map(|(data, signature)| SignedSet { data, signature })
        .collect();
    let check = |label: &[u8]| {
        crate::chain::verify_other_txt(&TestCrypto, &[other.anchor], &steps, label, NOW)
            .map(|(set, expires_at)| (set.name.as_bytes().to_vec(), expires_at))
    };
    assert_eq!(
        check(b"_dmarc"),
        Ok((wire(&name), NOW + MAX_BINDING_SECONDS))
    );
    assert_eq!(check(b"_other"), Err(Error::WrongOwner));
}
