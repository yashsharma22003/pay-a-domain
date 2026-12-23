use super::build::{txt, wire, Set};
use crate::{record::single_txt_string, *};
use std::{vec, vec::Vec};

fn txt_set() -> Set {
    Set::new(
        "a.example.com",
        TYPE_TXT,
        "example.com",
        vec![txt("one"), txt("two")],
    )
}

fn error(set: &Set) -> Error {
    RrSet::parse(&set.bytes(), TYPE_TXT).unwrap_err()
}

#[test]
fn reads_a_set() {
    let bytes = txt_set().bytes();
    let set = RrSet::parse(&bytes, TYPE_TXT).unwrap();
    assert_eq!(set.name.as_bytes(), wire("a.example.com"));
    assert_eq!(set.rrsig.signer.as_bytes(), wire("example.com"));
    assert_eq!((set.rrsig.inception, set.rrsig.expiration), (1_000, 2_000));
    let data: Vec<_> = set.records().map(|r| r.data.to_vec()).collect();
    assert_eq!(data, [txt("one"), txt("two")]);
}

// RFC 6605 section 6.1: published DNSKEY and DS for example.net.
#[test]
fn rfc6605_key_tag_and_ds() {
    let key = hex::decode(concat!(
        "0101030d1a88c88615d437fbb8bf9e1942a1929f28562706ae6c2bd399e7b1bfb6d1e9e7",
        "5b92b4aa42917ae1c61b701ef035c3fe7be3009cbafe5a2f71316c902dcf0d00"
    ))
    .unwrap();
    let key = DnsKey::parse(&key).unwrap();
    assert_eq!(key.key_tag(), 55648);
    assert!(key.is_zone_key() && !key.is_revoked());
    let ds =
        hex::decode("d9600d02b4c8c1fe2e7477127b27115656ad6256f424625bf5c1e2770ce6d6e37df61d17")
            .unwrap();
    let ds = Ds::parse(&ds).unwrap();
    assert_eq!((ds.key_tag, ds.algorithm, ds.digest_type), (55648, 13, 2));
}

// Rule 5
#[test]
fn every_truncation_is_refused() {
    let bytes = txt_set().bytes();
    let header = 18 + wire("example.com").len();
    let one_record = header + wire("a.example.com").len() + 10 + 4;
    for len in 0..bytes.len() {
        let result = RrSet::parse(&bytes[..len], TYPE_TXT).map(|_| ());
        // Cutting at a record boundary leaves a shorter but well-formed set;
        // the signature is what protects against that.
        let expected = match len {
            _ if len == header => Err(Error::EmptySet),
            _ if len == one_record => Ok(()),
            _ => Err(Error::Truncated),
        };
        assert_eq!(result, expected, "length {len}");
    }
}

// Rule 5
#[test]
fn leftover_bytes_are_refused() {
    let mut bytes = txt_set().bytes();
    bytes.push(0);
    assert_eq!(
        RrSet::parse(&bytes, TYPE_TXT).unwrap_err(),
        Error::Truncated
    );
    let mut two_strings = txt("one");
    two_strings.extend(txt("two"));
    assert_eq!(single_txt_string(&two_strings), Err(Error::TrailingBytes));
}

// Rule 5
#[test]
fn lengths_inside_records_are_checked() {
    let mut set = txt_set();
    set.records.truncate(1);
    set.records[0].data = vec![9, b'x'];
    assert_eq!(error(&set), Error::Truncated);
    set.records[0].data = vec![];
    assert_eq!(error(&set), Error::InvalidRecord);
    assert_eq!(DnsKey::parse(&[1, 0, 3]), Err(Error::Truncated));
    assert_eq!(DnsKey::parse(&[1, 0, 3, 8]), Err(Error::InvalidRecord));
    let mut ds = vec![0, 1, 8, 2];
    ds.extend([0; 31]);
    assert_eq!(Ds::parse(&ds), Err(Error::InvalidRecord));
}

// Rule 6
#[test]
fn a_set_shares_name_type_and_class() {
    let mut set = txt_set();
    set.records[1].name = wire("b.example.com");
    assert_eq!(error(&set), Error::MixedNames);
    let mut set = txt_set();
    set.records[1].rtype = TYPE_DS;
    assert_eq!(error(&set), Error::UnexpectedType);
    let mut set = txt_set();
    set.records[1].class = 3;
    assert_eq!(error(&set), Error::UnexpectedClass);
    let mut set = txt_set();
    set.records[1].ttl = 299;
    assert_eq!(error(&set), Error::TtlMismatch);
}

// Rule 7
#[test]
fn unusual_names_are_refused() {
    let cases = [
        (wire("A.example.com"), Error::UppercaseName),
        (vec![1, b'a', 0xc0, 0x0c], Error::CompressedName),
        (vec![0x41, b'a', 0], Error::CompressedName),
        (wire("*.example.com"), Error::LabelCount),
        (vec![3, b'a', b'.', b'b', 0], Error::InvalidName),
        (wire(&"abcdefg.".repeat(32)), Error::InvalidName),
    ];
    for (name, expected) in cases {
        let mut set = txt_set();
        for rr in &mut set.records {
            rr.name = name.clone();
        }
        assert_eq!(error(&set), expected, "{name:?}");
    }
    let mut set = txt_set();
    set.signer = wire("Example.com");
    assert_eq!(error(&set), Error::UppercaseName);
}

// Rule 7: a record synthesised from `*.example.com` keeps its label count.
#[test]
fn wildcard_label_count_is_refused() {
    for labels in [2, 4] {
        let mut set = txt_set();
        set.labels = labels;
        assert_eq!(error(&set), Error::LabelCount);
    }
}

// Rule 7
#[test]
fn cname_is_refused() {
    let mut set = Set::new(
        "a.example.com",
        5,
        "example.com",
        vec![wire("b.example.com")],
    );
    assert_eq!(error(&set), Error::UnexpectedType);
    assert_eq!(
        RrSet::parse(&set.bytes(), 5).unwrap_err(),
        Error::UnexpectedType
    );
    set.type_covered = TYPE_TXT;
    assert_eq!(error(&set), Error::UnexpectedType);
}

// Rule 4: the RRSIG covers another type, although the records are TXT.
#[test]
fn covered_type_must_match() {
    let mut set = txt_set();
    set.type_covered = TYPE_DS;
    assert_eq!(error(&set), Error::UnexpectedType);
}

#[test]
fn canonical_order_is_required() {
    let mut set = txt_set();
    set.records.reverse();
    assert_eq!(error(&set), Error::NotCanonicalOrder);
    let mut set = txt_set();
    set.records[1] = set.records[0].clone();
    assert_eq!(error(&set), Error::NotCanonicalOrder);
}
