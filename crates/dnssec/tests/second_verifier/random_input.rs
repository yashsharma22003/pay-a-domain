//! Damages chains at random. Nothing may panic, and whatever we accept, a
//! second verifier must accept with the same meaning.
//!
//! The runs are repeatable. `FUZZ_ROUNDS` and `FUZZ_SEED` change them.
use crate::reference::{payment, TestCrypto};
use dnssec::{verify, DnsKey, Network, Payment, RrSet, SignedSet, TYPE_DNSKEY, TYPE_DS, TYPE_TXT};
use testchain::{sign, sign_as_step, Request};

const NOW: u32 = 1_800_000_000;
const ZONE: &str = "acme.com";
const ADDRESS: &str = "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
const TYPES: [u16; 6] = [
    TYPE_DNSKEY,
    TYPE_DS,
    TYPE_DNSKEY,
    TYPE_DS,
    TYPE_DNSKEY,
    TYPE_TXT,
];

/// xorshift64*: enough to pick mutations.
struct Random(u64);

impl Random {
    fn from_env() -> Self {
        Self(env("FUZZ_SEED", 0x5eed).max(1))
    }

    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 32) as usize % limit
    }

    fn damage(&mut self, bytes: &mut Vec<u8>) {
        const EDGES: [u8; 8] = [0, 1, 0x3f, 0x40, 0x7f, 0x80, 0xc0, 0xff];
        if bytes.is_empty() {
            return bytes.push(self.below(256) as u8);
        }
        let at = self.below(bytes.len());
        let len = 1 + self.below((bytes.len() - at).min(80));
        match self.below(7) {
            0 => bytes[at] ^= 1 << self.below(8),
            1 => bytes[at] = EDGES[self.below(EDGES.len())],
            2 => bytes[at] = bytes[at].wrapping_add(1),
            3 => bytes.insert(at, self.below(256) as u8),
            4 => drop(bytes.drain(at..at + len)),
            5 => bytes.truncate(at),
            _ => {
                let copy = bytes[at..at + len].to_vec();
                let to = self.below(bytes.len() + 1);
                bytes.splice(to..to, copy);
            }
        }
    }
}

fn env(name: &str, default: u64) -> u64 {
    std::env::var(name).map_or(default, |v| v.parse().unwrap())
}

fn good_chain() -> Vec<testchain::SignedSet> {
    sign(&Request {
        zone: ZONE.into(),
        payment: format!("v=sp1; net=testnet; addr={ADDRESS}"),
        signed_at: NOW - 1000,
        expires_at: NOW + 1000,
    })
}

/// Rebuilds the input from what the parser returned.
fn encode(set: &RrSet) -> Vec<u8> {
    let sig = &set.rrsig;
    let mut out = Vec::new();
    out.extend(sig.type_covered.to_be_bytes());
    out.extend([sig.algorithm, sig.labels]);
    out.extend(sig.original_ttl.to_be_bytes());
    out.extend(sig.expiration.to_be_bytes());
    out.extend(sig.inception.to_be_bytes());
    out.extend(sig.key_tag.to_be_bytes());
    out.extend(sig.signer.as_bytes());
    for record in set.records() {
        out.extend(record.name.as_bytes());
        out.extend(record.rtype.to_be_bytes());
        out.extend(record.class.to_be_bytes());
        out.extend(record.ttl.to_be_bytes());
        out.extend((record.data.len() as u16).to_be_bytes());
        out.extend(record.data);
    }
    out
}

// No byte may be skipped or read twice: that is how a signature ends up
// covering something other than what was understood.
#[test]
fn parser_accounts_for_every_byte() {
    let mut random = Random::from_env();
    let good = good_chain();
    let mut accepted = 0;
    let rounds = env("FUZZ_ROUNDS", 2_000) * 100;
    for _ in 0..rounds {
        let step = random.below(6);
        let mut data = good[step].data.clone();
        for _ in 0..=random.below(3) {
            random.damage(&mut data);
        }
        if let Ok(set) = RrSet::parse(&data, TYPES[step]) {
            assert_eq!(encode(&set), data);
            accepted += 1;
        }
    }
    println!("{accepted} of {rounds} damaged sets still parse");
    assert!(accepted > 0);
}

/// The one known difference. A key whose protocol field is not 3 must not be
/// used (RFC 4034 section 2.1.2). We ignore it unless it signs something, and
/// then refuse it; `hickory-proto` cannot read a set that contains one.
fn has_key_with_odd_protocol(step: &SignedSet, rtype: u16) -> bool {
    let set = RrSet::parse(step.data, rtype).expect("just accepted");
    rtype == TYPE_DNSKEY
        && set
            .records()
            .any(|r| DnsKey::parse(r.data).is_ok_and(|key| key.protocol != 3))
}

// The damaged step is signed again with the right key, so only the parsing and
// chain rules stand between it and acceptance.
#[test]
fn accepted_chains_mean_the_same_to_both_verifiers() {
    let mut random = Random::from_env();
    let good = good_chain();
    let anchor = testchain::anchor();
    let mut accepted = 0;
    let rounds = env("FUZZ_ROUNDS", 2_000);
    for _ in 0..rounds {
        let mut chain = good.clone();
        // Mostly the TXT step, which has the richest format.
        let step = if random.below(2) == 0 {
            5
        } else {
            random.below(6)
        };
        random.damage(&mut chain[step].data);
        chain[step].signature = sign_as_step(ZONE, step, &chain[step].data);

        let steps: Vec<_> = chain
            .iter()
            .map(|s| SignedSet {
                data: &s.data,
                signature: &s.signature,
            })
            .collect();
        let now = u64::from(NOW);
        let Ok(proof) = verify(&TestCrypto, &[anchor], &steps, Network::Testnet, now) else {
            continue;
        };
        accepted += 1;
        if has_key_with_odd_protocol(&steps[step], TYPES[step]) {
            continue;
        }
        let (zone, text) = payment(&anchor, &steps, NOW).expect("only we accept this chain");
        assert_eq!(zone.to_ascii(), "acme.com.");
        assert_eq!(proof.zone.as_bytes(), b"\x04acme\x03com\0");
        assert!(proof.expires_at >= now && proof.signed_at <= now);
        // No single change turns one valid address into another.
        match proof.payment {
            Payment::Account(_) => assert!(text.contains(ADDRESS), "{text}"),
            Payment::Contract(_) | Payment::Stopped => panic!("{text}"),
        }
    }
    println!("{accepted} of {rounds} damaged chains are still valid");
    assert!(accepted > 0);
}

// Without the keys, no change at all survives.
#[test]
fn any_change_without_the_keys_is_refused() {
    let mut random = Random::from_env();
    let good = good_chain();
    let anchor = testchain::anchor();
    for _ in 0..env("FUZZ_ROUNDS", 2_000) {
        let mut chain = good.clone();
        let set = &mut chain[random.below(6)];
        let before = set.clone();
        if random.below(2) == 0 {
            random.damage(&mut set.data);
        } else {
            random.damage(&mut set.signature);
        }
        if *set == before {
            continue;
        }
        let steps: Vec<_> = chain
            .iter()
            .map(|s| SignedSet {
                data: &s.data,
                signature: &s.signature,
            })
            .collect();
        let result = verify(&TestCrypto, &[anchor], &steps, Network::Testnet, NOW.into());
        assert!(result.is_err());
    }
}
