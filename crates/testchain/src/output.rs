//! The prover's JSON format, for tools that do not know which of the two
//! made a chain.
use crate::{sign, Request, SignedSet};
use serde_json::{json, Value};

/// Signs a chain at `now` for `valid` seconds. `address` may be `none`.
/// Fails only if the end of the validity does not fit in DNS time.
pub fn chain_json(zone: &str, address: &str, now: u64, valid: u32) -> Option<Value> {
    // Signed a little in the past: a ledger's clock runs behind this one.
    let signed_at = u32::try_from(now).ok()?.checked_sub(30)?;
    let sets = sign(&Request {
        zone: zone.into(),
        payment: format!("v=sp1; net=testnet; addr={address}"),
        signed_at,
        expires_at: signed_at.checked_add(valid)?,
    });
    Some(json!({
        "format": 1,
        "testRoot": true,
        "capturedAt": now,
        "zone": zone,
        "txtName": format!("_stellar-pay.{zone}"),
        "sets": sets.iter().map(set_json).collect::<Vec<_>>(),
    }))
}

fn set_json(set: &SignedSet) -> Value {
    json!({
        "name": set.name,
        "type": match set.rtype {
            dnssec::TYPE_DNSKEY => "DNSKEY",
            dnssec::TYPE_DS => "DS",
            _ => "TXT",
        },
        "data": hex::encode(&set.data),
        "signature": hex::encode(&set.signature),
    })
}
