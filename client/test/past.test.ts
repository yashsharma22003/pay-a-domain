import assert from "node:assert/strict";
import { test } from "node:test";
import { Asset } from "@stellar/stellar-sdk";
import { NETWORK, USDC } from "../src/index.ts";
import { paidBy } from "../src/past.ts";

// Taken from Horizon's answers about payments on testnet.
const COMPANY = "CD7Y67NI3WCRWNQDV36LLQ2NN6YKGPIFZYHHEPKV2Z2FBU5QEDYE5P5G";
const OTHER_COMPANY = "CB3CDXQTH2KLZAEOREUHGCUIV3LMS3BQICQKHXFJSV5X3VOYPTBCBR2T";
const SUPPLIER = "GCC3F744J55MLS7W2WAPLD5IA3D4G23PWVBA6JA2KSA7OP24W4DZ2GF6";
const XLM = Asset.native().contractId(NETWORK);

const signed = (id: string, created_at: string, from: string, amount: string, asset = {}) => ({
  id,
  created_at,
  transaction_hash: id.repeat(8),
  asset_balance_changes: [
    { asset_type: "native", type: "transfer", from, to: SUPPLIER, amount, ...asset },
  ],
});

test("only the company's own payments count, the oldest first", () => {
  const found = paidBy(COMPANY, XLM, [
    signed("3", "2026-12-30T10:33:47Z", OTHER_COMPANY, "25.0000000"),
    signed("2", "2026-12-30T04:45:07Z", COMPANY, "30.0000000"),
    signed("1", "2026-12-29T09:50:51Z", COMPANY, "25.5000001"),
    { id: "0", created_at: "2026-12-29T07:07:06Z", transaction_hash: "0" },
  ]);
  assert.deepEqual(
    found.map(({ id, to, amount }) => ({ id, to, amount })),
    [
      { id: "1", to: SUPPLIER, amount: 255_000_001n },
      { id: "2", to: SUPPLIER, amount: 300_000_000n },
    ],
  );
});

test("a payment in another token is not shown in the company's own", () => {
  const usdc = {
    asset_type: "credit_alphanum4",
    asset_code: "USDC",
    asset_issuer: USDC.getIssuer(),
  };
  const operations = [signed("1", "2026-12-30T10:13:02Z", COMPANY, "20.0000000", usdc)];
  assert.equal(paidBy(COMPANY, XLM, operations).length, 0);
  assert.equal(paidBy(COMPANY, USDC.contractId(NETWORK), operations).length, 1);
});
