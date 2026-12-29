import assert from "node:assert/strict";
import { test } from "node:test";
import { expiresAt, hasStrayCharacters, publishedAddress, signedAt } from "../src/payment.ts";

const ACCOUNT = `G${"A".repeat(55)}`;
const WALLET = `C${"B".repeat(55)}`;

/** A set's data with the given expiry, then records of one string each. */
function step(expiration: number, ...texts: string[]) {
  const rrsig = Buffer.alloc(18);
  rrsig.writeUInt32BE(expiration, 8);
  const records = texts.map((text) => Buffer.from(`\x0c_stellar-pay${text}`, "latin1"));
  rrsig.writeUInt32BE(expiration - 5, 12);
  return { data: Buffer.concat([rrsig, ...records]).toString("hex") };
}

test("the address is read from the record for the right network", () => {
  const both = step(9, `v=sp1; net=public; addr=${WALLET}`, `v=sp1; addr=${ACCOUNT}; net=testnet`);
  assert.equal(publishedAddress([step(9), both]), ACCOUNT);
  assert.equal(publishedAddress([both], "public"), WALLET);
  assert.equal(publishedAddress([step(9, "v=sp1; net=testnet; addr=none")]), "none");
  assert.equal(publishedAddress([step(9, `v=sp1; net=public; addr=${WALLET}`)]), undefined);
  assert.equal(publishedAddress([step(9, "hello")]), undefined);
});

test("characters that came along when the text was copied are noticed", () => {
  const good = `v=sp1; net=testnet; addr=${ACCOUNT}`;
  assert.equal(hasStrayCharacters([step(9, good, good)]), false);
  assert.equal(hasStrayCharacters([step(9, "v=sp1;net=testnet")]), false);
  for (const bad of [`\t${good}`, ` ${good}`, `${good} `, `"${good}"`]) {
    assert.equal(hasStrayCharacters([step(9, bad)]), true, JSON.stringify(bad));
  }
});

test("a chain expires with its first signature", () => {
  assert.equal(expiresAt([step(30), step(10), step(20)]), 10);
});

test("the last step says when the record was signed", () => {
  assert.equal(signedAt([step(30), step(20)]), 15);
});
