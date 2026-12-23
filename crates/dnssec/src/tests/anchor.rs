use super::fixtures::sha256;
use crate::{DnsKey, ROOT_KSK_2024};
use std::vec::Vec;

const XML: &str = include_str!("../../fixtures/root-anchors.xml");

fn field<'a>(entry: &'a str, tag: &str) -> &'a str {
    let open = std::format!("<{tag}>");
    let rest = &entry[entry.find(&open).unwrap() + open.len()..];
    &rest[..rest.find('<').unwrap()]
}

fn base64(text: &str) -> Vec<u8> {
    let (mut out, mut bits, mut count) = (Vec::new(), 0u32, 0);
    for c in text.bytes().filter(|c| *c != b'=') {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => panic!("not base64"),
        };
        bits = (bits << 6) | u32::from(digit);
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    out
}

#[test]
fn anchor_matches_iana() {
    let entry = XML
        .split("<KeyDigest ")
        .find(|e| e.contains("<KeyTag>38696<"))
        .unwrap();
    assert_eq!(field(entry, "Algorithm"), "8");
    assert_eq!(field(entry, "DigestType"), "2");
    let digest = hex::decode(field(entry, "Digest")).unwrap();
    assert_eq!(digest, ROOT_KSK_2024.digest);

    // The published key itself hashes to the published digest.
    let mut data = std::vec![1, 1, 3, 8];
    data.extend(base64(field(entry, "PublicKey")));
    let key = DnsKey::parse(&data).unwrap();
    assert_eq!(key.key_tag(), ROOT_KSK_2024.key_tag);
    assert_eq!(key.algorithm, ROOT_KSK_2024.algorithm);
    data.insert(0, 0);
    assert_eq!(sha256(&data), ROOT_KSK_2024.digest);
}
