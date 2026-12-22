import assert from "node:assert/strict";
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeAnswers, encodeName, encodeQuery, keyTag, signingOrder, TYPE } from "../src/wire.ts";

const FIXTURE = new URL(
  "../../crates/dnssec/fixtures/live_cloudflare_com_2026-12-22.json",
  import.meta.url,
);

/** Builds a Node key from DNSKEY data. */
function publicKey(dnskey: Buffer): KeyObject {
  const key = dnskey.subarray(4);
  const b64 = (b: Buffer) => b.toString("base64url");
  const jwk =
    dnskey[3] === 13
      ? { kty: "EC", crv: "P-256", x: b64(key.subarray(0, 32)), y: b64(key.subarray(32)) }
      : { kty: "RSA", e: b64(key.subarray(1, 4)), n: b64(key.subarray(4)) };
  return createPublicKey({ key: jwk, format: "jwk" });
}

function signatureIsValid(dnskey: Buffer, data: Buffer, signature: Buffer): boolean {
  return verify("sha256", data, { key: publicKey(dnskey), dsaEncoding: "ieee-p1363" }, signature);
}

// RFC 6605 section 6.1: published key and signature for www.example.net.
test("signing order matches a published signature", () => {
  const key = Buffer.concat([
    Buffer.from([1, 1, 3, 13]), // Flags 257, protocol 3, algorithm 13.
    Buffer.from(
      "GojIhhXUN/u4v54ZQqGSnyhWJwaubCvTmeexv7bR6edb" +
        "krSqQpF64cYbcB7wNcP+e+MAnLr+Wi9xMWyQLc8NAA==",
      "base64",
    ),
  ]);
  assert.equal(keyTag(key), 55648);
  const signature = Buffer.from(
    "qx6wLYqmh+l9oCKTN6qIc+bw6ya+KJ8oMz0YP107epXA" +
      "yGmt+3SNruPFKG7tZoLBLlUzGGus7ZwmwWep666VCw==",
    "base64",
  );
  const rrsig = {
    typeCovered: 1,
    algorithm: 13,
    labels: 3,
    originalTtl: 3600,
    expiration: Date.UTC(2010, 8, 9, 10, 4, 39) / 1000,
    inception: Date.UTC(2010, 7, 12, 10, 4, 39) / 1000,
    keyTag: 55648,
    signer: "example.net",
    signature,
  };
  const data = signingOrder("www.example.net", 1, rrsig, [Buffer.from([192, 0, 2, 1])]);
  assert.ok(signatureIsValid(key, data, signature));
});

test("every signature in the captured chain is valid according to Node", () => {
  const { sets } = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
    sets: { name: string; data: string; signature: string }[];
  };
  const records = (index: number): Buffer[] => {
    const data = Buffer.from(sets[index]!.data, "hex");
    const owner = encodeName(sets[index]!.name).length;
    let at = 18;
    while (data[at] !== 0) at += data[at]! + 1;
    const out: Buffer[] = [];
    for (at += 1; at < data.length; ) {
      const start = at + owner + 10;
      at = start + data.readUInt16BE(start - 2);
      out.push(data.subarray(start, at));
    }
    return out;
  };
  // Which step holds the keys that sign each step.
  [0, 0, 2, 2, 4, 4].forEach((keysAt, step) => {
    const data = Buffer.from(sets[step]!.data, "hex");
    const tag = data.readUInt16BE(16);
    const key = records(keysAt).find((k) => keyTag(k) === tag);
    assert.ok(key, `step ${step}: key ${tag} is present`);
    assert.ok(signatureIsValid(key, data, Buffer.from(sets[step]!.signature, "hex")));
  });
  // And each DS matches the key that signs the zone's key set.
  for (const [ds, keys] of [[1, 2], [3, 4]] as const) {
    const tag = Buffer.from(sets[keys]!.data, "hex").readUInt16BE(16);
    const key = records(keys).find((k) => keyTag(k) === tag)!;
    const digest = createHash("sha256").update(encodeName(sets[keys]!.name)).update(key).digest();
    assert.ok(records(ds).some((d) => d.subarray(4).equals(digest)));
  }
});

test("records are sorted, unique and use the original TTL", () => {
  const rrsig = {
    typeCovered: 16,
    algorithm: 13,
    labels: 1,
    originalTtl: 7,
    expiration: 2,
    inception: 1,
    keyTag: 3,
    signer: "a",
    signature: Buffer.alloc(0),
  };
  const [x, y, z] = [Buffer.from([1, 0xff]), Buffer.from([1, 0x02]), Buffer.from([1])];
  const out = signingOrder("a", 16, rrsig, [x, y, z, y]);
  const record = (data: string) => `016100${"0010"}${"0001"}${"00000007"}${data}`;
  assert.equal(
    out.toString("hex"),
    "00100d01000000070000000200000001" + "0003" + "016100" +
      record("000101") + record("00020102") + record("000201ff"),
  );
});

function response(answer: string, flags = "8000", count = "0001"): Buffer {
  const question = Buffer.concat([encodeName("Example.com"), Buffer.from("00100001", "hex")]);
  const header = Buffer.from(`0000${flags}0001${count}00000000`, "hex");
  return Buffer.concat([header, question, Buffer.from(answer, "hex")]);
}

test("answers are decoded, with names expanded and lowercased", () => {
  const { rcode, answers } = decodeAnswers(response("c00c" + "00100001" + "00000005" + "00020161"));
  assert.equal(rcode, 0);
  assert.deepEqual(answers, [
    { name: "example.com", type: TYPE.TXT, class: 1, data: Buffer.from([1, 0x61]) },
  ]);
});

test("malformed responses are refused", () => {
  assert.throws(() => decodeAnswers(response("", "0000", "0000")), /not a DNS response/);
  assert.throws(() => decodeAnswers(response("", "8200", "0000")), /truncated DNS response/);
  assert.throws(() => decodeAnswers(response("c01d")), /bad compression pointer/);
  assert.throws(
    () => decodeAnswers(response("c00c" + "00100001" + "00000005" + "00090161")),
    /truncated record/,
  );
});

test("queries ask for DNSSEC data", () => {
  assert.equal(
    encodeQuery("com", TYPE.DS).toString("hex"),
    "000001100001000000000001" + "03636f6d00" + "002b0001" + "0000291000000080000000",
  );
});
