//! Signs a complete six-step chain, from a test root key to a payment record.
//!
//! It uses the algorithms a real `.com` domain uses (RSA-2048 root, P-256
//! below) and record sets of the same size. The keys are in this repository, so
//! **a registry that trusts this root proves nothing about real domains**.
#[cfg(target_family = "wasm")]
mod browser;
mod output;

pub use output::chain_json;

use dnssec::{ALG_P256_SHA256, ALG_RSA_SHA256, DIGEST_SHA256, TYPE_DNSKEY, TYPE_DS, TYPE_TXT};
use num_bigint::BigUint;
use p256::ecdsa::{signature::Signer, Signature, SigningKey};
use sha2::{Digest, Sha256};

const TTL: u32 = 300;
const KSK: u16 = 257;
const ZSK: u16 = 256;

/// What to sign.
#[derive(Clone, Debug)]
pub struct Request {
    /// A domain directly below a top-level domain, such as `acme.test`.
    pub zone: String,
    /// Text of the payment record, such as `v=sp1; net=testnet; addr=none`.
    pub payment: String,
    /// Inception of every signature, in Unix time.
    pub signed_at: u32,
    /// Expiration of every signature, in Unix time.
    pub expires_at: u32,
}

/// One step of the proof.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignedSet {
    pub name: String,
    pub rtype: u16,
    /// RRSIG data without the signature, then the records in canonical order.
    pub data: Vec<u8>,
    pub signature: Vec<u8>,
}

/// The test root key. Give this to a demo registry's constructor.
pub fn anchor() -> dnssec::Anchor {
    let key = Key::root(KSK);
    dnssec::Anchor {
        key_tag: key.tag(),
        algorithm: key.algorithm(),
        digest: key.digest(""),
    }
}

/// Signs all six steps.
///
/// # Panics
/// If `zone` is not two labels, or a name or text is too long for DNS.
pub fn sign(request: &Request) -> Vec<SignedSet> {
    let zone = request.zone.as_str();
    let tld = tld_of(zone);
    let keys = signers(zone);
    let [root_ksk, root_zsk, tld_ksk, tld_zsk, zone_ksk, zone_zsk] = &keys;

    // The real root publishes four or so 2048-bit keys during a rollover.
    let mut root_keys = vec![root_ksk.data(), root_zsk.data()];
    root_keys.extend([unused_root_key(KSK), unused_root_key(ZSK)]);
    let payment_name = format!("_stellar-pay.{zone}");
    let payment = character_string(&request.payment);

    let steps = [
        ("", TYPE_DNSKEY, "", root_keys),
        (tld, TYPE_DS, "", vec![tld_ksk.ds(tld)]),
        (tld, TYPE_DNSKEY, tld, vec![tld_ksk.data(), tld_zsk.data()]),
        (zone, TYPE_DS, tld, vec![zone_ksk.ds(zone)]),
        (
            zone,
            TYPE_DNSKEY,
            zone,
            vec![zone_ksk.data(), zone_zsk.data()],
        ),
        (&payment_name, TYPE_TXT, zone, vec![payment]),
    ];
    let sets = steps.into_iter().zip(&keys);
    sets.map(|((name, rtype, signer, records), key)| {
        let data = signing_input(request, name, rtype, records, signer, key);
        SignedSet {
            name: name.into(),
            rtype,
            signature: key.sign(&data),
            data,
        }
    })
    .collect()
}

/// Signs any bytes with the key that signs step `step` (0 to 5) for `zone`.
/// Tests use it to give damaged data a valid signature.
pub fn sign_as_step(zone: &str, step: usize, data: &[u8]) -> Vec<u8> {
    signers(zone)[step].sign(data)
}

/// The key that signs each step.
fn signers(zone: &str) -> [Key; 6] {
    let tld = tld_of(zone);
    [
        Key::root(KSK),
        Key::root(ZSK),
        Key::p256(KSK, tld),
        Key::p256(ZSK, tld),
        Key::p256(KSK, zone),
        Key::p256(ZSK, zone),
    ]
}

fn tld_of(zone: &str) -> &str {
    let (_, tld) = zone.split_once('.').expect("zone below a TLD");
    assert!(!tld.contains('.'), "zone directly below a TLD");
    tld
}

/// RRSIG header and records in signing order (RFC 4034 sections 3.1.8.1, 6).
fn signing_input(
    request: &Request,
    name: &str,
    rtype: u16,
    mut records: Vec<Vec<u8>>,
    signer: &str,
    key: &Key,
) -> Vec<u8> {
    records.sort();
    let mut out = Vec::new();
    out.extend(rtype.to_be_bytes());
    out.push(key.algorithm());
    out.push(name.split('.').filter(|label| !label.is_empty()).count() as u8);
    out.extend(TTL.to_be_bytes());
    out.extend(request.expires_at.to_be_bytes());
    out.extend(request.signed_at.to_be_bytes());
    out.extend(key.tag().to_be_bytes());
    out.extend(wire_name(signer));
    for data in records {
        out.extend(wire_name(name));
        out.extend(rtype.to_be_bytes());
        out.extend(1u16.to_be_bytes()); // class IN
        out.extend(TTL.to_be_bytes());
        out.extend(
            u16::try_from(data.len())
                .expect("record size")
                .to_be_bytes(),
        );
        out.extend(data);
    }
    out
}

fn wire_name(name: &str) -> Vec<u8> {
    let labels = name.split('.').filter(|label| !label.is_empty());
    let mut out: Vec<u8> = labels.flat_map(character_string).collect();
    out.push(0);
    out
}

/// A length byte, then the text. Names and TXT data both use this form.
fn character_string(text: &str) -> Vec<u8> {
    let len = u8::try_from(text.len()).expect("text up to 255 bytes");
    [&[len], text.as_bytes()].concat()
}

fn sha256(data: &[u8]) -> [u8; 32] {
    Sha256::digest(data).into()
}

struct Key {
    flags: u16,
    secret: Secret,
}

enum Secret {
    Rsa { n: BigUint, d: BigUint },
    P256(SigningKey),
}

impl Key {
    /// Both root keys share one RSA key pair and differ only in their flags.
    fn root(flags: u16) -> Self {
        let file = include_str!("../../dnssec/fixtures/test_rsa_key.json");
        let file: serde_json::Value = serde_json::from_str(file).expect("key file");
        let number = |field: &str| {
            let text = file[field].as_str().expect("key field");
            BigUint::parse_bytes(text.as_bytes(), 16).expect("hex number")
        };
        let (n, d) = (number("n"), number("d"));
        Self {
            flags,
            secret: Secret::Rsa { n, d },
        }
    }

    /// Derived from the zone name, so the same zone always has the same keys.
    fn p256(flags: u16, zone: &str) -> Self {
        let seed = sha256(format!("test key {flags} {zone}").as_bytes());
        let secret = SigningKey::from_slice(&seed).expect("hash below the curve order");
        Self {
            flags,
            secret: Secret::P256(secret),
        }
    }

    fn algorithm(&self) -> u8 {
        match self.secret {
            Secret::Rsa { .. } => ALG_RSA_SHA256,
            Secret::P256(_) => ALG_P256_SHA256,
        }
    }

    fn data(&self) -> Vec<u8> {
        let public = match &self.secret {
            Secret::Rsa { n, .. } => [&[3, 1, 0, 1], &rsa_bytes(n)[..]].concat(),
            Secret::P256(key) => key.verifying_key().to_sec1_point(false).as_bytes()[1..].to_vec(),
        };
        dnskey(self.flags, self.algorithm(), &public)
    }

    fn tag(&self) -> u16 {
        let data = self.data();
        dnssec::DnsKey::parse(&data).expect("own key").key_tag()
    }

    fn digest(&self, zone: &str) -> [u8; 32] {
        sha256(&[wire_name(zone), self.data()].concat())
    }

    fn ds(&self, zone: &str) -> Vec<u8> {
        let mut out = self.tag().to_be_bytes().to_vec();
        out.extend([self.algorithm(), DIGEST_SHA256]);
        out.extend(self.digest(zone));
        out
    }

    fn sign(&self, data: &[u8]) -> Vec<u8> {
        match &self.secret {
            Secret::Rsa { n, d } => {
                let block = BigUint::from_bytes_be(&padded_block(&sha256(data)));
                rsa_bytes(&block.modpow(d, n)).to_vec()
            }
            Secret::P256(key) => {
                let signature: Signature = key.sign(data);
                signature.to_bytes().to_vec()
            }
        }
    }
}

fn dnskey(flags: u16, algorithm: u8, public: &[u8]) -> Vec<u8> {
    [&flags.to_be_bytes()[..], &[3, algorithm], public].concat()
}

/// A key nobody holds. It only makes the root key set as large as the real one.
fn unused_root_key(flags: u16) -> Vec<u8> {
    let mut modulus: Vec<u8> = (0..8u8).flat_map(|i| sha256(&[flags as u8, i])).collect();
    modulus[0] |= 0x80;
    modulus[255] |= 1;
    dnskey(
        flags,
        ALG_RSA_SHA256,
        &[&[3, 1, 0, 1], &modulus[..]].concat(),
    )
}

fn rsa_bytes(value: &BigUint) -> [u8; 256] {
    let bytes = value.to_bytes_be();
    let mut out = [0; 256];
    out[256 - bytes.len()..].copy_from_slice(&bytes);
    out
}

/// PKCS#1 v1.5 padding for SHA-256 (RFC 8017 section 9.2).
fn padded_block(digest: &[u8; 32]) -> [u8; 256] {
    const DIGEST_INFO: [u8; 19] = [
        0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01,
        0x05, 0x00, 0x04, 0x20,
    ];
    let mut block = [0xff; 256];
    block[0] = 0;
    block[1] = 1;
    block[204] = 0;
    block[205..224].copy_from_slice(&DIGEST_INFO);
    block[224..].copy_from_slice(digest);
    block
}
