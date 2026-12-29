import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import type { Receipt, Signer } from "client";
import { signTestChain } from "../src/testchain.ts";
import { warning, Watcher, whyProve } from "../src/watcher.ts";

const HOUR = 3600;
const NOW = 1_800_000_000;
const OLD = `G${"A".repeat(55)}`;
const NEW = `G${"B".repeat(55)}`;

const published = (address: string, hours: number) => ({ address, expiresAt: NOW + hours * HOUR });
const holds = (address: string, hours: number) => ({
  address,
  expiresAt: new Date((NOW + hours * HOUR) * 1000),
  signedAt: new Date(0),
});

test("a change in DNS is submitted at once", () => {
  assert.equal(whyProve(published(NEW, 24), holds(OLD, 100), OLD, NOW), "new address");
  assert.equal(whyProve(published("none", 24), holds(OLD, 100), OLD, NOW), "payments stopped");
  assert.equal(whyProve(published(OLD, 24), undefined, undefined, NOW), "no valid proof yet");
});

test("a stop is submitted even when the registry holds no valid address", () => {
  // Otherwise the old address could be proven again while its signature lasts.
  assert.equal(whyProve(published("none", 24), undefined, undefined, NOW), "payments stopped");
  assert.equal(whyProve(published("none", 24), undefined, "none", NOW), undefined);
});

test("a proof is renewed before it runs out, if the new one lasts longer", () => {
  assert.equal(whyProve(published(OLD, 24), holds(OLD, 19), OLD, NOW), undefined);
  assert.equal(whyProve(published(OLD, 24), holds(OLD, 17), OLD, NOW), "proof runs out soon");
  assert.equal(whyProve(published(OLD, 17.5), holds(OLD, 17), OLD, NOW), undefined);
});

/** Stands in for DNS, the registry and the payee policy. */
function world() {
  const state = {
    dns: OLD,
    held: undefined as string | undefined,
    signedAt: new Date(0),
    payableFrom: new Date(0),
    approved: true,
  };
  const receipt = { hash: "hash" } as Receipt;
  const watcher = new Watcher({
    root: "demo",
    sender: { address: OLD } as Signer,
    account: "C",
    source: async (domain) => signTestChain(domain, state.dns),
    stellar: {
      resolve: async () => 
        state.held === undefined ? undefined : { ...holds(state.held, 1e6), signedAt: state.signedAt },
      prove: async () => {
        state.held = state.dns === "none" ? undefined : state.dns;
        return receipt;
      },
      link: async () => receipt,
      payee: async () =>
        !state.approved
          ? "DomainNotApproved"
          : state.held === undefined
            ? "NoCurrentAddress"
            : { address: state.held, expiresAt: new Date(), payableFrom: state.payableFrom },
    },
  });
  const round = async () => {
    const outcomes = [];
    for await (const outcome of watcher.round(["acme.test"])) outcomes.push(outcome);
    return outcomes;
  };
  const warnings = async () =>
    (await round()).flatMap((outcome) => (outcome.did === "warned" ? [outcome.change] : []));
  return { state, round, warnings };
}
const [FIRST, SECOND, THIEF] = [1, 2, 3].map(() => Keypair.random().publicKey()) as [
  string,
  string,
  string,
];
const LATER = new Date(Date.now() + 48 * HOUR * 1000);

test("a changed address is warned about once, with the old one and the time left", async () => {
  const { state, warnings } = world();
  state.dns = state.held = FIRST;
  assert.deepEqual(await warnings(), []);

  state.dns = SECOND;
  state.payableFrom = LATER;
  assert.deepEqual(await warnings(), [{ from: FIRST, to: SECOND, payableFrom: LATER }]);
  assert.deepEqual(await warnings(), []);
});

test("a change that someone else submitted is warned about too", async () => {
  const { state, warnings } = world();
  state.dns = state.held = FIRST;
  await warnings();

  // A thief had the DNS for a moment, and it already looks normal again.
  state.held = THIEF;
  state.payableFrom = LATER;
  const [change] = await warnings();
  assert.deepEqual(change, { from: FIRST, to: THIEF, payableFrom: LATER });
});

test("a DNS answer from before a change is not submitted", async () => {
  const { state, round } = world();
  state.dns = FIRST;
  state.held = SECOND;
  state.signedAt = LATER;
  const [linked] = await round();
  assert.equal(linked?.did === "linked" && linked.why, SECOND);
  assert.deepEqual(await round(), [{ domain: "acme.test", did: "nothing", why: SECOND }]);
  assert.equal(state.held, SECOND);
});

test("stopping payments first does not hide a change", async () => {
  const { state, warnings } = world();
  state.dns = state.held = FIRST;
  await warnings();
  state.dns = "none";
  assert.deepEqual(await warnings(), []);
  state.dns = THIEF;
  assert.equal((await warnings())[0]?.from, FIRST);
});

test("a watcher that starts late still warns while the address waits", async () => {
  const { state, warnings } = world();
  state.dns = state.held = THIEF;
  state.payableFrom = LATER;
  assert.deepEqual(await warnings(), [{ from: undefined, to: THIEF, payableFrom: LATER }]);
});

test("a domain that the company stopped is left alone", async () => {
  const { state, round } = world();
  state.dns = state.held = FIRST;
  state.approved = false;
  assert.deepEqual(
    (await round()).map(({ did }) => did),
    ["nothing"],
  );
});

test("a warning names both addresses and what to do", () => {
  const text = warning("acme.com", { from: FIRST, to: THIEF, payableFrom: LATER });
  const time = LATER.toISOString().slice(0, 19).replace("T", " ");
  for (const part of ["acme.com", FIRST, THIEF, time, "stop paying"]) {
    assert.ok(text.includes(part), part);
  }
  const past = warning("acme.com", { from: FIRST, to: THIEF, payableFrom: new Date(0) });
  assert.ok(past.includes("can already pay it"));
});
