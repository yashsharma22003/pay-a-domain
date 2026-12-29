use crate::{reader::Reader, Error, Name};

pub const TYPE_TXT: u16 = 16;
pub const TYPE_DS: u16 = 43;
pub const TYPE_DNSKEY: u16 = 48;
const CLASS_IN: u16 = 1;

pub const ALG_RSA_SHA256: u8 = 8;
pub const ALG_P256_SHA256: u8 = 13;
pub const ALG_ED25519: u8 = 15;
pub const DIGEST_SHA256: u8 = 2;

/// RRSIG data up to and including the signer name (RFC 4034 section 3.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rrsig<'a> {
    pub type_covered: u16,
    pub algorithm: u8,
    pub labels: u8,
    pub original_ttl: u32,
    pub expiration: u32,
    pub inception: u32,
    pub key_tag: u16,
    pub signer: Name<'a>,
}

impl<'a> Rrsig<'a> {
    fn read(r: &mut Reader<'a>) -> Result<Self, Error> {
        Ok(Self {
            type_covered: r.u16()?,
            algorithm: r.u8()?,
            labels: r.u8()?,
            original_ttl: r.u32()?,
            expiration: r.u32()?,
            inception: r.u32()?,
            key_tag: r.u16()?,
            signer: r.name()?,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Record<'a> {
    pub name: Name<'a>,
    pub rtype: u16,
    pub class: u16,
    pub ttl: u32,
    pub data: &'a [u8],
}

impl<'a> Record<'a> {
    fn read(r: &mut Reader<'a>) -> Result<Self, Error> {
        let name = r.name()?;
        let rtype = r.u16()?;
        let class = r.u16()?;
        let ttl = r.u32()?;
        let len = r.u16()? as usize;
        Ok(Self {
            name,
            rtype,
            class,
            ttl,
            data: r.take(len)?,
        })
    }
}

/// A record set exactly as it was signed: RRSIG header, then every record.
#[derive(Clone, Copy, Debug)]
pub struct RrSet<'a> {
    pub rrsig: Rrsig<'a>,
    pub name: Name<'a>,
    records: &'a [u8],
}

impl<'a> RrSet<'a> {
    /// Checks the whole set. Afterwards, `records` cannot fail.
    pub fn parse(bytes: &'a [u8], rtype: u16) -> Result<Self, Error> {
        let mut r = Reader::new(bytes);
        let rrsig = Rrsig::read(&mut r)?;
        if rrsig.type_covered != rtype {
            return Err(Error::UnexpectedType);
        }
        let records = r.rest();
        let mut first: Option<Name<'a>> = None;
        let mut previous: Option<&'a [u8]> = None;
        while !r.is_empty() {
            let record = Record::read(&mut r)?;
            if *first.get_or_insert(record.name) != record.name {
                return Err(Error::MixedNames);
            }
            if record.rtype != rtype {
                return Err(Error::UnexpectedType);
            }
            if record.class != CLASS_IN {
                return Err(Error::UnexpectedClass);
            }
            if record.ttl != rrsig.original_ttl {
                return Err(Error::TtlMismatch);
            }
            // RFC 4034 section 6.3: compared as unsigned bytes, no repeats.
            if previous.is_some_and(|p| p >= record.data) {
                return Err(Error::NotCanonicalOrder);
            }
            previous = Some(record.data);
            match rtype {
                TYPE_DNSKEY => drop(DnsKey::parse(record.data)?),
                TYPE_DS => drop(Ds::parse(record.data)?),
                TYPE_TXT => check_txt(record.data)?,
                _ => return Err(Error::UnexpectedType),
            }
        }
        let name = first.ok_or(Error::EmptySet)?;
        if rrsig.labels as usize != name.label_count() {
            return Err(Error::LabelCount);
        }
        Ok(Self {
            rrsig,
            name,
            records,
        })
    }

    pub fn records(&self) -> impl Iterator<Item = Record<'a>> {
        let mut r = Reader::new(self.records);
        // `parse` already read every record, so this stops only at the end.
        core::iter::from_fn(move || Record::read(&mut r).ok())
    }
}

/// DNSKEY data (RFC 4034 section 2.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DnsKey<'a> {
    pub flags: u16,
    pub protocol: u8,
    pub algorithm: u8,
    pub public_key: &'a [u8],
    /// The whole record data, which the key tag and DS digest cover.
    pub data: &'a [u8],
}

impl<'a> DnsKey<'a> {
    pub fn parse(data: &'a [u8]) -> Result<Self, Error> {
        let mut r = Reader::new(data);
        let key = Self {
            flags: r.u16()?,
            protocol: r.u8()?,
            algorithm: r.u8()?,
            public_key: r.rest(),
            data,
        };
        if key.public_key.is_empty() {
            return Err(Error::InvalidRecord);
        }
        Ok(key)
    }

    pub fn is_zone_key(&self) -> bool {
        self.flags & 0x0100 != 0
    }

    pub fn is_revoked(&self) -> bool {
        self.flags & 0x0080 != 0
    }

    /// RFC 4034 appendix B.
    pub fn key_tag(&self) -> u16 {
        let mut sum: u32 = 0;
        for (i, byte) in self.data.iter().enumerate() {
            let value = if i % 2 == 0 {
                u32::from(*byte) << 8
            } else {
                u32::from(*byte)
            };
            // Record data is under 64 KiB, so the sum stays below 2^32.
            sum += value;
        }
        sum += sum >> 16;
        sum as u16
    }
}

/// DS data (RFC 4034 section 5.1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ds<'a> {
    pub key_tag: u16,
    pub algorithm: u8,
    pub digest_type: u8,
    pub digest: &'a [u8],
}

impl<'a> Ds<'a> {
    pub fn parse(data: &'a [u8]) -> Result<Self, Error> {
        let mut r = Reader::new(data);
        let ds = Self {
            key_tag: r.u16()?,
            algorithm: r.u8()?,
            digest_type: r.u8()?,
            digest: r.rest(),
        };
        let valid = match ds.digest_type {
            DIGEST_SHA256 => ds.digest.len() == 32,
            _ => !ds.digest.is_empty(),
        };
        if !valid {
            return Err(Error::InvalidRecord);
        }
        Ok(ds)
    }
}

/// TXT data is one or more length-prefixed strings filling the record.
fn check_txt(data: &[u8]) -> Result<(), Error> {
    if data.is_empty() {
        return Err(Error::InvalidRecord);
    }
    let mut r = Reader::new(data);
    while !r.is_empty() {
        txt_string(&mut r)?;
    }
    Ok(())
}

fn txt_string<'a>(r: &mut Reader<'a>) -> Result<&'a [u8], Error> {
    let len = r.u8()? as usize;
    r.take(len)
}

/// The text of a TXT record that holds exactly one string.
pub(crate) fn single_txt_string(data: &[u8]) -> Result<&[u8], Error> {
    let mut r = Reader::new(data);
    let text = txt_string(&mut r)?;
    r.finish()?;
    Ok(text)
}
