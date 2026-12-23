//! Writes a test chain in the prover's JSON format, or the test root key.
use serde_json::{json, Value};
use std::{
    error::Error,
    time::{SystemTime, UNIX_EPOCH},
};
use testchain::{anchor, sign, Request, SignedSet};

const USAGE: &str = "Usage:
  testchain anchor
  testchain sign <domain> <address or none> [valid seconds, default 30 days]";

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    let output = match args[..] {
        ["anchor"] => anchor_json(),
        ["sign", zone, address] => chain_json(zone, address, 30 * 24 * 60 * 60)?,
        ["sign", zone, address, seconds] => chain_json(zone, address, seconds.parse()?)?,
        _ => return Err(USAGE.into()),
    };
    println!("{output:#}");
    Ok(())
}

/// In the shape the registry's constructor takes.
fn anchor_json() -> Value {
    let anchor = anchor();
    json!([{
        "algorithm": anchor.algorithm,
        "digest": hex::encode(anchor.digest),
        "key_tag": anchor.key_tag,
    }])
}

fn chain_json(zone: &str, address: &str, valid: u32) -> Result<Value, Box<dyn Error>> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    // Signed a little in the past: a ledger's clock runs behind this one.
    let signed_at = u32::try_from(now)? - 30;
    let sets = sign(&Request {
        zone: zone.into(),
        payment: format!("v=sp1; net=testnet; addr={address}"),
        signed_at,
        expires_at: signed_at.checked_add(valid).ok_or("too long")?,
    });
    Ok(json!({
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
