import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { Account, Keypair, Operation, rpc } from "@stellar/stellar-sdk";
import { patient, sendClassic, server } from "../src/network.ts";

/** What the public node answers when too many people ask at once. */
const BUSY = { code: -32004, message: "preflight queue full; retry later" };

beforeEach(() => {
  mock.reset();
  // Nobody wants to wait for the pauses between two attempts.
  mock.method(globalThis, "setTimeout", (next: () => void) => setImmediate(next));
});

/** Fails with each error in turn, then answers. */
function failing(...errors: unknown[]) {
  return mock.fn(async () => {
    if (errors.length > 0) throw errors.shift();
    return "answer";
  });
}

test("a busy node is asked again", async () => {
  assert.equal(await patient(failing(BUSY, BUSY, BUSY, BUSY)), "answer");
});

test("a node that stays busy is named as the reason", async () => {
  await assert.rejects(patient(failing(...Array(6).fill(BUSY))), /public node is busy/);
});

test("the node's own answers are final", async () => {
  for (const answer of [{ code: 404, message: "not found" }, { code: -32600, message: "invalid" }]) {
    const question = failing(answer);
    await assert.rejects(patient(question), (error) => error === answer);
    assert.equal(question.mock.callCount(), 1);
  }
});

test("a transaction that finds the queue full is sent again, unchanged", async () => {
  const key = Keypair.random();
  const answers = ["TRY_AGAIN_LATER", "PENDING"];
  const sent: string[] = [];
  mock.method(server, "getAccount", async () => new Account(key.publicKey(), "1"));
  mock.method(server, "sendTransaction", async (tx: { hash(): Uint8Array }) => {
    sent.push(Buffer.from(tx.hash()).toString("hex"));
    return { status: answers.shift() };
  });
  mock.method(server, "getTransaction", async () => ({
    status:
      answers.length === 0
        ? rpc.Api.GetTransactionStatus.SUCCESS
        : rpc.Api.GetTransactionStatus.NOT_FOUND,
  }));
  await sendClassic([Operation.bumpSequence({ bumpTo: "5" })], [key]);
  assert.equal(sent.length, 2);
  assert.equal(sent[0], sent[1]);
});
