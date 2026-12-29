//! The rules in section 5 of docs/spec.md. Comments give the rule numbers.
use crate::{
    ed25519, p256, payment, rsa, Crypto, DnsKey, Ds, Error, Name, Network, Payment, RrSet, Rrsig,
    ALG_ED25519, ALG_P256_SHA256, ALG_RSA_SHA256, DIGEST_SHA256, TYPE_DNSKEY, TYPE_DS, TYPE_TXT,
};

/// The label under a zone that holds its payment string.
const PAYMENT_LABEL: &[u8] = b"_stellar-pay";

/// A binding never outlives its proof by more than this.
pub const MAX_BINDING_SECONDS: u64 = 7 * 24 * 60 * 60;

/// DNSKEY data of the largest supported key: 4 bytes, then an RSA key as in
/// RFC 3110, whose exponent takes 4 bytes.
const MAX_KEY_DATA: usize = 4 + 4 + rsa::MAX_BYTES;
const MAX_NAME: usize = 255;

/// SHA-256 digest of a root key trusted from the start.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Anchor {
    pub key_tag: u16,
    pub algorithm: u8,
    pub digest: [u8; 32],
}

/// KSK-2024, as published in IANA's root-anchors.xml.
pub const ROOT_KSK_2024: Anchor = Anchor {
    key_tag: 38696,
    algorithm: ALG_RSA_SHA256,
    digest: [
        0x68, 0x3d, 0x2d, 0x0a, 0xcb, 0x8c, 0x9b, 0x71, 0x2a, 0x19, 0x48, 0xb2, 0x7f, 0x74, 0x12,
        0x19, 0x29, 0x8d, 0x0a, 0x45, 0x0d, 0x61, 0x2c, 0x48, 0x3a, 0xf4, 0x44, 0xa4, 0xc0, 0xfb,
        0x2b, 0x16,
    ],
};

/// One step of a proof.
#[derive(Clone, Copy, Debug)]
pub struct SignedSet<'a> {
    /// RRSIG data without the signature, then the records in canonical order.
    pub data: &'a [u8],
    pub signature: &'a [u8],
}

/// What a valid chain proves.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Proof<'a> {
    pub zone: Name<'a>,
    pub payment: Payment,
    /// Inception time of the TXT signature. Orders one record against another.
    pub signed_at: u64,
    /// Last second at which the binding may be used.
    pub expires_at: u64,
}

/// Checks a whole chain: root keys, TLD DS, TLD keys, zone DS, zone keys, TXT.
///
/// `now` is the current Unix time. The caller must also apply
/// [`check_replacement`] against the binding it already holds.
pub fn verify<'a>(
    crypto: &impl Crypto,
    anchors: &[Anchor],
    chain: &[SignedSet<'a>],
    network: Network,
    now: u64,
) -> Result<Proof<'a>, Error> {
    let (zone_steps, txt_step) = split_steps(chain)?;
    let zone = verify_zone(crypto, anchors, zone_steps, now)?;
    let txt = RrSet::parse(txt_step.data, TYPE_TXT)?;
    // Rule 4: only this exact name.
    if txt.name.split_first() != Some((PAYMENT_LABEL, zone.name)) {
        return Err(Error::WrongOwner);
    }
    let expires_at = verify_txt(crypto, &zone, &txt, txt_step, now)?;
    Ok(Proof {
        zone: zone.name,
        payment: payment::find(&txt, network)?,
        signed_at: u64::from(txt.rrsig.inception),
        expires_at,
    })
}

/// A zone whose keys are proven, without any payment record.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ProvenZone<'a> {
    pub name: Name<'a>,
    /// Earliest signature expiry in the chain.
    pub expires_at: u64,
}

/// Checks only the first five steps of a chain, from the root keys to the
/// zone's own keys. It says nothing about whom to pay.
pub fn verify_zone_keys<'a>(
    crypto: &impl Crypto,
    anchors: &[Anchor],
    chain: &[SignedSet<'a>],
    now: u64,
) -> Result<ProvenZone<'a>, Error> {
    let steps = chain.try_into().map_err(|_| Error::WrongStepCount)?;
    let zone = verify_zone(crypto, anchors, steps, now)?;
    Ok(ProvenZone {
        name: zone.name,
        expires_at: u64::from(zone.expires_at),
    })
}

/// Rule 14: a new proof may replace the binding held for the same domain only
/// if its TXT was signed later, or says the same thing.
///
/// `current_signed_at` and `current` must be kept after a binding expires.
/// Otherwise an old record could be replayed once the newer one lapses.
pub fn check_replacement(
    current_signed_at: u64,
    current: &Payment,
    new: &Proof,
) -> Result<(), Error> {
    if new.signed_at < current_signed_at {
        Err(Error::OlderThanCurrent)
    } else if new.signed_at == current_signed_at && new.payment != *current {
        Err(Error::ConflictsWithCurrent)
    } else {
        Ok(())
    }
}

/// Rule 4: exactly six steps.
fn split_steps<'c, 'a>(
    chain: &'c [SignedSet<'a>],
) -> Result<(&'c [SignedSet<'a>; 5], &'c SignedSet<'a>), Error> {
    let chain: &[SignedSet<'a>; 6] = chain.try_into().map_err(|_| Error::WrongStepCount)?;
    let (zone_steps, rest) = chain.split_first_chunk().ok_or(Error::WrongStepCount)?;
    Ok((zone_steps, &rest[0]))
}

/// A zone whose keys have been proven from the root.
struct Zone<'a> {
    name: Name<'a>,
    keys: RrSet<'a>,
    /// Earliest signature expiry so far.
    expires_at: u32,
}

/// The first five steps. Each call uses only keys returned by the one before
/// it (rule 1).
fn verify_zone<'a>(
    crypto: &impl Crypto,
    anchors: &[Anchor],
    steps: &[SignedSet<'a>; 5],
    now: u64,
) -> Result<Zone<'a>, Error> {
    let now = u32::try_from(now).map_err(|_| Error::TimeOutOfRange)?;
    let [root_keys, tld_ds, tld_keys, zone_ds, zone_keys] = steps;

    let trusted = anchors.iter().map(|anchor| Ds {
        key_tag: anchor.key_tag,
        algorithm: anchor.algorithm,
        digest_type: DIGEST_SHA256,
        digest: &anchor.digest,
    });
    let root = verify_keys(crypto, Name::ROOT, trusted, root_keys, u32::MAX, now)?;
    let tld = verify_delegation(crypto, &root, tld_ds, tld_keys, now)?;
    verify_delegation(crypto, &tld, zone_ds, zone_keys, now)
}

/// From a proven parent zone to a zone directly below it.
fn verify_delegation<'a>(
    crypto: &impl Crypto,
    parent: &Zone<'a>,
    ds_step: &SignedSet<'a>,
    keys_step: &SignedSet<'a>,
    now: u32,
) -> Result<Zone<'a>, Error> {
    let ds = RrSet::parse(ds_step.data, TYPE_DS)?;
    // Rule 2: the parent speaks only for names directly below itself.
    if ds.name.split_first().map(|(_, above)| above) != Some(parent.name) {
        return Err(Error::WrongOwner);
    }
    check_signed_by(crypto, parent, &ds, ds_step, now)?;
    let expires_at = parent.expires_at.min(ds.rrsig.expiration);
    let trusted = ds.records().filter_map(|r| Ds::parse(r.data).ok());
    verify_keys(crypto, ds.name, trusted, keys_step, expires_at, now)
}

/// Checks a zone's key set against digests its parent vouched for.
fn verify_keys<'a, 'd>(
    crypto: &impl Crypto,
    name: Name<'a>,
    trusted: impl Iterator<Item = Ds<'d>>,
    step: &SignedSet<'a>,
    expires_at: u32,
    now: u32,
) -> Result<Zone<'a>, Error> {
    let keys = RrSet::parse(step.data, TYPE_DNSKEY)?;
    if keys.name != name {
        return Err(Error::WrongOwner);
    }
    check_signer_and_time(name, &keys.rrsig, now)?;
    let key = find_key(&keys, &keys.rrsig)?;
    check_digest(crypto, name, &key, trusted)?;
    check_signature(crypto, &key, step)?;
    Ok(Zone {
        name,
        expires_at: expires_at.min(keys.rrsig.expiration),
        keys,
    })
}

/// Checks the last step and returns when the binding expires (rule 13).
fn verify_txt(
    crypto: &impl Crypto,
    zone: &Zone,
    txt: &RrSet,
    step: &SignedSet,
    now: u64,
) -> Result<u64, Error> {
    let now32 = u32::try_from(now).map_err(|_| Error::TimeOutOfRange)?;
    check_signed_by(crypto, zone, txt, step, now32)?;
    let earliest = u64::from(zone.expires_at.min(txt.rrsig.expiration));
    Ok(earliest.min(now + MAX_BINDING_SECONDS))
}

fn check_signed_by(
    crypto: &impl Crypto,
    zone: &Zone,
    set: &RrSet,
    step: &SignedSet,
    now: u32,
) -> Result<(), Error> {
    check_signer_and_time(zone.name, &set.rrsig, now)?;
    check_signature(crypto, &find_key(&zone.keys, &set.rrsig)?, step)
}

fn check_signer_and_time(zone: Name, rrsig: &Rrsig, now: u32) -> Result<(), Error> {
    // Rule 2
    if rrsig.signer != zone {
        return Err(Error::WrongSigner);
    }
    // Rule 12. Plain comparison instead of serial number arithmetic: it can
    // only refuse more, and only for signatures that run past 2106.
    if now < rrsig.inception {
        return Err(Error::NotYetValid);
    }
    if now > rrsig.expiration {
        return Err(Error::Expired);
    }
    Ok(())
}

/// Rule 3: the one usable key that fits the RRSIG.
fn find_key<'a>(keys: &RrSet<'a>, rrsig: &Rrsig) -> Result<DnsKey<'a>, Error> {
    if !matches!(
        rrsig.algorithm,
        ALG_RSA_SHA256 | ALG_P256_SHA256 | ALG_ED25519
    ) {
        return Err(Error::UnsupportedAlgorithm);
    }
    let mut found = None;
    let mut refused = Error::KeyNotFound;
    for record in keys.records() {
        let key = DnsKey::parse(record.data)?;
        if key.algorithm != rrsig.algorithm || key.key_tag() != rrsig.key_tag {
            continue;
        }
        if key.protocol != 3 {
            refused = Error::WrongKeyProtocol;
        } else if !key.is_zone_key() {
            refused = Error::NotZoneKey;
        } else if key.is_revoked() {
            refused = Error::RevokedKey;
        } else if found.replace(key).is_some() {
            return Err(Error::AmbiguousKey);
        }
    }
    found.ok_or(refused)
}

/// RFC 4034 section 5.1.4: the digest covers the owner name and key data.
fn check_digest<'d>(
    crypto: &impl Crypto,
    zone: Name,
    key: &DnsKey,
    trusted: impl Iterator<Item = Ds<'d>>,
) -> Result<(), Error> {
    let name = zone.as_bytes();
    let mut buffer = [0; MAX_NAME + MAX_KEY_DATA];
    let len = name.len() + key.data.len();
    if key.data.len() > MAX_KEY_DATA {
        return Err(match key.algorithm {
            ALG_RSA_SHA256 => Error::UnsupportedRsaKey,
            ALG_P256_SHA256 => Error::InvalidP256Key,
            _ => Error::InvalidEd25519Key,
        });
    }
    buffer[..name.len()].copy_from_slice(name);
    buffer[name.len()..len].copy_from_slice(key.data);
    let digest = crypto.sha256(&buffer[..len]);

    let tag = key.key_tag();
    let mut result = Err(Error::NoTrustedDigest);
    for ds in trusted {
        if ds.key_tag == tag && ds.algorithm == key.algorithm && ds.digest_type == DIGEST_SHA256 {
            if ds.digest == digest {
                return Ok(());
            }
            result = Err(Error::DigestMismatch);
        }
    }
    result
}

fn check_signature(crypto: &impl Crypto, key: &DnsKey, step: &SignedSet) -> Result<(), Error> {
    match key.algorithm {
        ALG_RSA_SHA256 => rsa::verify(key.public_key, &crypto.sha256(step.data), step.signature),
        ALG_P256_SHA256 => p256::verify(crypto, key.public_key, step.data, step.signature),
        ALG_ED25519 => ed25519::verify(crypto, key.public_key, step.data, step.signature),
        _ => Err(Error::UnsupportedAlgorithm),
    }
}

/// Test builds only: no published domain has the payment record yet, so live
/// tests prove some other TXT name. Compiled out of every other build.
#[cfg(test)]
pub(crate) fn verify_other_txt<'a>(
    crypto: &impl Crypto,
    anchors: &[Anchor],
    chain: &[SignedSet<'a>],
    label: &[u8],
    now: u64,
) -> Result<(RrSet<'a>, u64), Error> {
    let (zone_steps, txt_step) = split_steps(chain)?;
    let zone = verify_zone(crypto, anchors, zone_steps, now)?;
    let txt = RrSet::parse(txt_step.data, TYPE_TXT)?;
    if txt.name.split_first() != Some((label, zone.name)) {
        return Err(Error::WrongOwner);
    }
    let expires_at = verify_txt(crypto, &zone, &txt, txt_step, now)?;
    Ok((txt, expires_at))
}
