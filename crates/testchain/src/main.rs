//! Writes a test chain in the prover's JSON format, or the test root key.
use serde_json::{json, Value};
use std::{
    error::Error,
    time::{SystemTime, UNIX_EPOCH},
};
use testchain::{anchor, chain_json};

const USAGE: &str = "Usage:
  testchain anchor
  testchain sign <domain> <address or none> [valid seconds, default 30 days]";

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    let output = match args[..] {
        ["anchor"] => anchor_json(),
        ["sign", zone, address] => sign_now(zone, address, 30 * 24 * 60 * 60)?,
        ["sign", zone, address, seconds] => sign_now(zone, address, seconds.parse()?)?,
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

fn sign_now(zone: &str, address: &str, valid: u32) -> Result<Value, Box<dyn Error>> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    Ok(chain_json(zone, address, now, valid).ok_or("too long")?)
}
