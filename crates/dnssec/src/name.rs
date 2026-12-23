use crate::Error;

const MAX_NAME: usize = 255;

/// A checked, lowercase, uncompressed domain name in wire format.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Name<'a>(&'a [u8]);

impl<'a> Name<'a> {
    pub const ROOT: Name<'static> = Name(&[0]);

    /// Reads one name from the front of `bytes` and returns what follows it.
    pub(crate) fn split_from(bytes: &'a [u8]) -> Result<(Self, &'a [u8]), Error> {
        let mut at = 0;
        loop {
            let len = *bytes.get(at).ok_or(Error::Truncated)? as usize;
            at += 1;
            if len > 63 {
                return Err(Error::CompressedName);
            }
            if at + len > MAX_NAME {
                return Err(Error::InvalidName);
            }
            if len == 0 {
                let (name, rest) = bytes.split_at(at);
                return Ok((Name(name), rest));
            }
            for byte in bytes.get(at..at + len).ok_or(Error::Truncated)? {
                match byte {
                    b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' => {}
                    b'A'..=b'Z' => return Err(Error::UppercaseName),
                    // A literal `*` owner is a wildcard record.
                    b'*' => return Err(Error::LabelCount),
                    _ => return Err(Error::InvalidName),
                }
            }
            at += len;
        }
    }

    /// Wire bytes, including the final zero byte.
    pub fn as_bytes(&self) -> &'a [u8] {
        self.0
    }

    pub fn is_root(&self) -> bool {
        self.0.len() == 1
    }

    /// Number of labels, not counting the root.
    pub fn label_count(&self) -> usize {
        let mut name = *self;
        let mut count = 0;
        while let Some((_, parent)) = name.split_first() {
            count += 1;
            name = parent;
        }
        count
    }

    /// The leftmost label and the name above it. `None` for the root.
    pub fn split_first(&self) -> Option<(&'a [u8], Name<'a>)> {
        if self.is_root() {
            return None;
        }
        let (label, parent) = self.0[1..].split_at(self.0[0] as usize);
        Some((label, Name(parent)))
    }
}
