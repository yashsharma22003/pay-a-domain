//! Lets the web app sign test domains without a server. One buffer carries the
//! input in and the result out, so no memory has to be handed over.
use crate::chain_json;
use std::sync::Mutex;

static BUFFER: Mutex<Vec<u8>> = Mutex::new(Vec::new());

/// Makes room for `len` bytes of input and returns where to write them.
#[no_mangle]
pub extern "C" fn buffer(len: usize) -> *const u8 {
    let mut buffer = BUFFER.lock().unwrap();
    buffer.resize(len, 0);
    buffer.as_ptr()
}

/// Reads `<domain> <address or none> <now> <valid seconds>` from the buffer,
/// replaces it with the chain as JSON, and returns the length of that.
#[no_mangle]
pub extern "C" fn sign_chain() -> usize {
    let mut buffer = BUFFER.lock().unwrap();
    let input = String::from_utf8(buffer.clone()).unwrap();
    let args: Vec<_> = input.split(' ').collect();
    let [zone, address, now, valid] = args[..] else {
        panic!("four values")
    };
    let chain = chain_json(zone, address, now.parse().unwrap(), valid.parse().unwrap());
    *buffer = chain.unwrap().to_string().into_bytes();
    buffer.len()
}
