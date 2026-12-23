//! The payment string: `v=sp1; net=testnet; addr=G...`.
//!
//! Three fields separated by `;`, with optional spaces around each. `v` comes
//! first; `net` and `addr` each appear once, in either order. `addr` is a
//! Stellar `G...` account, a `C...` contract such as a smart wallet, or `none`.
use crate::{record::single_txt_string, Error, RrSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Network {
    Testnet,
    Public,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Payment {
    /// Ed25519 public key of the account to pay.
    Account([u8; 32]),
    /// ID of the contract to pay.
    Contract([u8; 32]),
    /// `addr=none`: stop paying this domain.
    Stopped,
}

/// Finds the only payment string for `network`. Every record in the set must
/// be a valid payment string, whichever network it is for.
pub(crate) fn find(set: &RrSet, network: Network) -> Result<Payment, Error> {
    let (mut testnet, mut public) = (None, None);
    for record in set.records() {
        let (found, payment) = parse(single_txt_string(record.data)?)?;
        let slot = match found {
            Network::Testnet => &mut testnet,
            Network::Public => &mut public,
        };
        if slot.replace(payment).is_some() {
            return Err(Error::DuplicatePayment);
        }
    }
    match network {
        Network::Testnet => testnet,
        Network::Public => public,
    }
    .ok_or(Error::NoPayment)
}

pub fn parse(text: &[u8]) -> Result<(Network, Payment), Error> {
    let mut fields = text.split(|b| *b == b';').map(trim_spaces);
    if fields.next() != Some(b"v=sp1") {
        return Err(Error::InvalidPayment);
    }
    let (mut network, mut payment) = (None, None);
    for field in fields {
        let repeated = if let Some(value) = field.strip_prefix(b"net=") {
            let value = match value {
                b"testnet" => Network::Testnet,
                b"public" => Network::Public,
                _ => return Err(Error::UnknownNetwork),
            };
            network.replace(value).is_some()
        } else if let Some(value) = field.strip_prefix(b"addr=") {
            let value = match value {
                b"none" => Payment::Stopped,
                _ => decode_address(value)?,
            };
            payment.replace(value).is_some()
        } else {
            return Err(Error::UnknownField);
        };
        if repeated {
            return Err(Error::InvalidPayment);
        }
    }
    network.zip(payment).ok_or(Error::InvalidPayment)
}

fn trim_spaces(mut field: &[u8]) -> &[u8] {
    while let [b' ', rest @ ..] = field {
        field = rest;
    }
    while let [rest @ .., b' '] = field {
        field = rest;
    }
    field
}

/// Decodes a `G...` or `C...` address (SEP-23): base32 of a version byte, 32
/// bytes and a checksum.
fn decode_address(text: &[u8]) -> Result<Payment, Error> {
    const VERSION_ACCOUNT: u8 = 6 << 3;
    const VERSION_CONTRACT: u8 = 2 << 3;
    // 56 characters of 5 bits are exactly 35 bytes, so no bits are left over.
    let text: &[u8; 56] = text.try_into().map_err(|_| Error::InvalidAddress)?;
    let mut raw = [0u8; 35];
    for (chars, bytes) in text.chunks_exact(8).zip(raw.chunks_exact_mut(5)) {
        let mut group = 0u64;
        for c in chars {
            let digit = match c {
                b'A'..=b'Z' => c - b'A',
                b'2'..=b'7' => c - b'2' + 26,
                _ => return Err(Error::InvalidAddress),
            };
            group = (group << 5) | u64::from(digit);
        }
        bytes.copy_from_slice(&group.to_be_bytes()[3..]);
    }
    let (body, checksum) = raw.split_at(33);
    if checksum != crc16_xmodem(body).to_le_bytes() {
        return Err(Error::InvalidAddress);
    }
    let mut id = [0; 32];
    id.copy_from_slice(&body[1..]);
    match body[0] {
        VERSION_ACCOUNT => Ok(Payment::Account(id)),
        VERSION_CONTRACT => Ok(Payment::Contract(id)),
        _ => Err(Error::InvalidAddress),
    }
}

fn crc16_xmodem(bytes: &[u8]) -> u16 {
    let mut crc = 0u16;
    for byte in bytes {
        crc ^= u16::from(*byte) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ 0x1021
            } else {
                crc << 1
            };
        }
    }
    crc
}
