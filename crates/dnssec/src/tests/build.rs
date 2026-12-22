//! Builds record sets in signing order, including deliberately broken ones.
use std::vec::Vec;

#[derive(Clone)]
pub struct Rr {
    pub name: Vec<u8>,
    pub rtype: u16,
    pub class: u16,
    pub ttl: u32,
    pub data: Vec<u8>,
}

#[derive(Clone)]
pub struct Set {
    pub type_covered: u16,
    pub algorithm: u8,
    pub labels: u8,
    pub original_ttl: u32,
    pub expiration: u32,
    pub inception: u32,
    pub key_tag: u16,
    pub signer: Vec<u8>,
    pub records: Vec<Rr>,
}

/// Text name to wire format, with no validation.
pub fn wire(name: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for label in name.split('.').filter(|l| !l.is_empty()) {
        out.push(label.len() as u8);
        out.extend_from_slice(label.as_bytes());
    }
    out.push(0);
    out
}

pub fn txt(text: &str) -> Vec<u8> {
    let mut out = std::vec![text.len() as u8];
    out.extend_from_slice(text.as_bytes());
    out
}

impl Set {
    pub fn new(name: &str, rtype: u16, signer: &str, mut data: Vec<Vec<u8>>) -> Self {
        data.sort();
        let records = data
            .into_iter()
            .map(|data| Rr {
                name: wire(name),
                rtype,
                class: 1,
                ttl: 300,
                data,
            })
            .collect();
        Self {
            type_covered: rtype,
            algorithm: 13,
            labels: name.split('.').filter(|l| !l.is_empty()).count() as u8,
            original_ttl: 300,
            expiration: 2_000,
            inception: 1_000,
            key_tag: 0,
            signer: wire(signer),
            records,
        }
    }

    pub fn bytes(&self) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend(self.type_covered.to_be_bytes());
        out.push(self.algorithm);
        out.push(self.labels);
        out.extend(self.original_ttl.to_be_bytes());
        out.extend(self.expiration.to_be_bytes());
        out.extend(self.inception.to_be_bytes());
        out.extend(self.key_tag.to_be_bytes());
        out.extend(&self.signer);
        for rr in &self.records {
            out.extend(&rr.name);
            out.extend(rr.rtype.to_be_bytes());
            out.extend(rr.class.to_be_bytes());
            out.extend(rr.ttl.to_be_bytes());
            out.extend((rr.data.len() as u16).to_be_bytes());
            out.extend(&rr.data);
        }
        out
    }
}
