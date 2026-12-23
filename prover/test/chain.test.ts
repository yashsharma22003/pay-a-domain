import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchChain, parseZone } from "../src/chain.ts";
import type { Lookup } from "../src/doh.ts";
import { encodeName, keyTag, labelCount, TYPE, type Rr } from "../src/wire.ts";

const NOW = 1_000_000;

interface Signature {
  tag: number;
  signer: string;
  algorithm?: number;
  labels?: number;
  inception?: number;
  expiration?: number;
  fill?: number;
}

function rrsig(name: string, type: number, s: Signature): Rr {
  const data = Buffer.alloc(18);
  data.writeUInt16BE(type, 0);
  data.writeUInt8(s.algorithm ?? 13, 2);
  data.writeUInt8(s.labels ?? labelCount(name), 3);
  data.writeUInt32BE(300, 4);
  data.writeUInt32BE(s.expiration ?? NOW + 10, 8);
  data.writeUInt32BE(s.inception ?? NOW - 10, 12);
  data.writeUInt16BE(s.tag, 16);
  const signature = Buffer.alloc(64, s.fill ?? 0xee);
  return {
    name,
    type: TYPE.RRSIG,
    class: 1,
    data: Buffer.concat([data, encodeName(s.signer), signature]),
  };
}

/** DNSKEY data whose key tag is `tag`, which must be above 1100. */
function key(tag: number): Buffer {
  const data = Buffer.alloc(68);
  data.writeUInt16BE(256, 0);
  data.writeUInt8(3, 2);
  data.writeUInt8(13, 3);
  data.writeUInt16BE((tag - keyTag(data)) & 0xffff, 4);
  assert.equal(keyTag(data), tag);
  return data;
}

function ds(tag: number, digestType = 2): Buffer {
  return Buffer.concat([Buffer.from([tag >> 8, tag & 0xff, 13, digestType]), Buffer.alloc(32)]);
}

/** Made-up answers with placeholder signatures: the prover checks none. */
function answers(): Map<string, Rr[]> {
  const map = new Map<string, Rr[]>();
  const add = (name: string, type: number, data: Buffer[], signature: Signature) =>
    map.set(`${name} ${type}`, [
      ...data.map((d) => ({ name, type, class: 1, data: d })),
      rrsig(name, type, signature),
    ]);
  add("", TYPE.DNSKEY, [key(38696), key(1500)], { tag: 38696, signer: "" });
  add("com", TYPE.DS, [ds(2000)], { tag: 1500, signer: "" });
  add("com", TYPE.DNSKEY, [key(2000), key(2001)], { tag: 2000, signer: "com" });
  add("acme.com", TYPE.DS, [ds(3000)], { tag: 2001, signer: "com" });
  add("acme.com", TYPE.DNSKEY, [key(3000), key(3001)], { tag: 3000, signer: "acme.com" });
  add("_stellar-pay.acme.com", TYPE.TXT, [Buffer.from("\x03one")], {
    tag: 3001,
    signer: "acme.com",
  });
  return map;
}

function run(map: Map<string, Rr[]>, domain = "acme.com") {
  const lookup: Lookup = async (name, type) => map.get(`${name} ${type}`) ?? [];
  return fetchChain(domain, lookup, NOW);
}

const TXT_NAME = "_stellar-pay.acme.com";
const TXT_KEY = `${TXT_NAME} ${TYPE.TXT}`;

function withTxtSignatures(...signatures: Signature[]) {
  const map = answers();
  const txt = map.get(TXT_KEY)![0]!;
  map.set(TXT_KEY, [txt, ...signatures.map((s) => rrsig(TXT_NAME, TYPE.TXT, s))]);
  return run(map);
}

test("the six sets come out in order, ending at _stellar-pay", async () => {
  const chain = await run(answers(), "Acme.com.");
  assert.equal(chain.zone, "acme.com");
  assert.equal(chain.txtName, TXT_NAME);
  assert.deepEqual(
    chain.sets.map((s) => `${s.name} ${s.type}`),
    [" DNSKEY", "com DS", "com DNSKEY", "acme.com DS", "acme.com DNSKEY", `${TXT_NAME} TXT`],
  );
});

test("the longest-lived usable signature is chosen", async () => {
  const signer = "acme.com";
  const chain = await withTxtSignatures(
    { tag: 3001, signer, fill: 1 },
    { tag: 3001, signer, fill: 2, expiration: NOW + 20 },
    { tag: 3001, signer, fill: 3, expiration: NOW + 30, algorithm: 15 },
    { tag: 9999, signer, fill: 4, expiration: NOW + 30 },
  );
  assert.equal(chain.sets[5]!.signature, "02".repeat(64));
});

test("each unusable signature has its own message", async () => {
  const signer = "acme.com";
  const cases: [Signature, RegExp][] = [
    [{ tag: 3001, signer: "com" }, /no signature signed by "acme.com"/],
    [{ tag: 3001, signer, labels: 2 }, /not a wildcard/],
    [{ tag: 3001, signer, algorithm: 15 }, /supported algorithm/],
    [{ tag: 9999, signer }, /key the previous step proves/],
    [{ tag: 3001, signer, expiration: NOW - 1 }, /valid now/],
    [{ tag: 3001, signer, inception: NOW + 1 }, /valid now/],
  ];
  for (const [signature, message] of cases) {
    await assert.rejects(withTxtSignatures(signature), message);
  }
  await assert.rejects(withTxtSignatures(), /not signed/);
});

test("missing records, CNAMEs and SHA-1 digests are explained", async () => {
  let map = answers();
  map.delete(TXT_KEY);
  await assert.rejects(run(map), /_stellar-pay\.acme\.com TXT: no such record/);

  map = answers();
  map.delete(`acme.com ${TYPE.DS}`);
  await assert.rejects(run(map), /acme\.com DS: .*not signed with DNSSEC/);

  map = answers();
  map.set(TXT_KEY, [{ name: TXT_NAME, type: TYPE.CNAME, class: 1, data: encodeName("x") }]);
  await assert.rejects(run(map), /CNAME/);

  map = answers();
  map.get(`acme.com ${TYPE.DS}`)![0]!.data = ds(3000, 1);
  await assert.rejects(run(map), /acme\.com DNSKEY: no signature made by a key/);
});

test("only domains directly below a top-level domain are accepted", () => {
  assert.equal(parseZone("Acme.COM."), "acme.com");
  for (const bad of ["com", "a.acme.com", "acme..com", "-acme.com", "ac_me.com", "", "acme.com/x"]) {
    assert.throws(() => parseZone(bad), /not a domain directly below/, bad);
  }
});
