//! A second verifier built on `hickory-proto`, a widely used DNS library. It
//! reads the same bytes but shares no parsing, hashing or signature code with
//! this crate.
use dnssec::{Anchor, Crypto, SignedSet};
use hickory_proto::{
    dnssec::{
        rdata::{DNSSECRData, DNSKEY, DS, RRSIG},
        DigestType, Verifier,
    },
    rr::{DNSClass, Name, RData, Record},
    serialize::binary::{BinDecodable, BinDecoder},
};
use p256::ecdsa::{signature::Verifier as _, Signature, VerifyingKey};
use sha2::{Digest, Sha256};

/// What a contract gets from Stellar: SHA-256, P-256 with low `s` only, and
/// strict Ed25519.
pub struct TestCrypto;

impl Crypto for TestCrypto {
    fn sha256(&self, data: &[u8]) -> [u8; 32] {
        Sha256::digest(data).into()
    }

    fn verify_p256(&self, public_key: &[u8; 65], message: &[u8], signature: &[u8; 64]) -> bool {
        let Ok(key) = VerifyingKey::from_sec1_bytes(public_key) else {
            return false;
        };
        let signature = Signature::from_slice(signature).expect("checked range");
        signature.normalize_s() == signature && key.verify(message, &signature).is_ok()
    }

    fn verify_ed25519(&self, public_key: &[u8; 32], message: &[u8], signature: &[u8; 64]) -> bool {
        ed25519_dalek::VerifyingKey::from_bytes(public_key)
            .is_ok_and(|key| key.verify_strict(message, &signature.into()).is_ok())
    }
}

/// Bytes before the signer name in RRSIG data.
const RRSIG_FIXED: usize = 18;
const TYPE_RRSIG: u16 = 46;

struct Set {
    rrsig: RRSIG,
    name: Name,
    records: Vec<Record>,
}

impl Set {
    fn read(step: &SignedSet) -> Option<Self> {
        let mut decoder = BinDecoder::new(step.data.get(RRSIG_FIXED..)?);
        Name::read(&mut decoder).ok()?;
        let (header, records) = step.data.split_at(RRSIG_FIXED + decoder.index());

        let mut rest = records;
        let mut parsed = Vec::new();
        while !rest.is_empty() {
            let mut decoder = BinDecoder::new(rest);
            parsed.push(Record::read(&mut decoder).ok()?);
            rest = &rest[decoder.index()..];
        }
        let name = parsed.first()?.name.clone();
        Some(Self {
            rrsig: rrsig(header, step.signature)?,
            name,
            records: parsed,
        })
    }

    fn keys(&self) -> impl Iterator<Item = &DNSKEY> {
        self.records.iter().filter_map(|r| match &r.data {
            RData::DNSSEC(DNSSECRData::DNSKEY(key)) => Some(key),
            _ => None,
        })
    }

    fn ds(&self) -> impl Iterator<Item = &DS> {
        self.records.iter().filter_map(|r| match &r.data {
            RData::DNSSEC(DNSSECRData::DS(ds)) => Some(ds),
            _ => None,
        })
    }

    /// Signed by one of `keys`, for the zone `signer`, and valid at `now`.
    fn signed_by<'a>(
        &self,
        mut keys: impl Iterator<Item = &'a DNSKEY>,
        signer: &Name,
        now: u32,
    ) -> bool {
        let input = self.rrsig.input();
        input.signer_name == *signer
            && (input.sig_inception.get()..=input.sig_expiration.get()).contains(&now)
            && keys.any(|key| {
                key.zone_key()
                    && !key.revoke()
                    && key.calculate_key_tag().ok() == Some(input.key_tag)
                    && key
                        .verify_rrsig(&self.name, DNSClass::IN, &self.rrsig, self.records.iter())
                        .is_ok()
            })
    }
}

/// Decodes the signature as the RRSIG record it came from.
fn rrsig(header: &[u8], signature: &[u8]) -> Option<RRSIG> {
    let mut wire = vec![0]; // owner name, unused
    wire.extend(TYPE_RRSIG.to_be_bytes());
    wire.extend(1u16.to_be_bytes());
    wire.extend(0u32.to_be_bytes());
    wire.extend(
        u16::try_from(header.len() + signature.len())
            .ok()?
            .to_be_bytes(),
    );
    wire.extend(header);
    wire.extend(signature);
    match Record::from_bytes(&wire).ok()?.data {
        RData::DNSSEC(DNSSECRData::RRSIG(rrsig)) => Some(rrsig),
        _ => None,
    }
}

/// The zone whose keys the first five steps prove.
pub fn zone_keys(anchor: &Anchor, steps: &[SignedSet], now: u32) -> Option<Name> {
    walk(anchor, steps, now).map(|(zone, _)| zone)
}

/// The zone and the text of its single payment record.
pub fn payment(anchor: &Anchor, steps: &[SignedSet], now: u32) -> Option<(Name, String)> {
    let (zone, keys) = walk(anchor, steps.get(..5)?, now)?;
    let txt = Set::read(steps.get(5)?)?;
    let expected = Name::from_ascii("_stellar-pay")
        .ok()?
        .append_domain(&zone)
        .ok()?;
    if txt.name != expected || !txt.signed_by(keys.keys(), &zone, now) {
        return None;
    }
    let [record] = &txt.records[..] else {
        return None;
    };
    match &record.data {
        RData::TXT(txt) => Some((zone, txt.to_string())),
        _ => None,
    }
}

fn walk(anchor: &Anchor, steps: &[SignedSet], now: u32) -> Option<(Name, Set)> {
    let root = Name::root();
    let mut keys = Set::read(steps.first()?)?;
    let anchored = keys.keys().filter(|key| {
        let digest = key.to_digest(&root, DigestType::SHA256);
        digest.is_ok_and(|digest| digest.as_ref() == anchor.digest)
    });
    if keys.name != root || !keys.signed_by(anchored, &root, now) {
        return None;
    }
    let mut zone = root;
    for pair in steps[1..].chunks(2) {
        let [ds, child] = pair else { return None };
        let (ds, child) = (Set::read(ds)?, Set::read(child)?);
        let below = ds.name.base_name() == zone && !ds.name.is_root();
        if !below || !ds.signed_by(keys.keys(), &zone, now) || child.name != ds.name {
            return None;
        }
        let vouched = child.keys().filter(|key| {
            ds.ds().any(|ds| {
                ds.digest_type() == DigestType::SHA256
                    && ds.covers(&child.name, key).unwrap_or(false)
            })
        });
        if !child.signed_by(vouched, &child.name, now) {
            return None;
        }
        zone = child.name.clone();
        keys = child;
    }
    Some((zone, keys))
}
