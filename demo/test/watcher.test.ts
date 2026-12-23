import assert from "node:assert/strict";
import { test } from "node:test";
import { whyProve } from "../src/watcher.ts";

const HOUR = 3600;
const NOW = 1_800_000_000;
const OLD = `G${"A".repeat(55)}`;
const NEW = `G${"B".repeat(55)}`;

const published = (address: string, hours: number) => ({ address, expiresAt: NOW + hours * HOUR });
const holds = (address: string, hours: number) => ({
  address,
  expiresAt: new Date((NOW + hours * HOUR) * 1000),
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
  assert.equal(whyProve(published(OLD, 24), holds(OLD, 13), OLD, NOW), undefined);
  assert.equal(whyProve(published(OLD, 24), holds(OLD, 11), OLD, NOW), "proof runs out soon");
  assert.equal(whyProve(published(OLD, 11.5), holds(OLD, 11), OLD, NOW), undefined);
});
