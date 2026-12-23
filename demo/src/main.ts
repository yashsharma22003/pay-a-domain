/**
 * A company pays a supplier's domain on testnet, then faces the ways such a
 * payment usually goes wrong. Every step is a real transaction, refusals
 * included. Takes about four minutes.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import {
  Company,
  deployment,
  fund,
  issue,
  keySigner,
  mint,
  openAccount,
  prove as submitProof,
  sendClassic,
  UNIT,
} from "client";
import { signTestChain } from "./testchain.ts";

const AMOUNT = 100n * UNIT;

// Fresh names, so that every run starts with domains the registry has not seen.
const run = randomBytes(2).toString("hex");
const domain = `acme-${run}.test`;
const lookalike = `acrne-${run}.test`;

function report(step: string, outcome: string, hash: string) {
  const url = `https://stellar.expert/explorer/testnet/tx/${hash}`;
  console.log(`${outcome.padEnd(26)} ${step}\n${" ".repeat(27)}${url}`);
}

console.log("Creating wallets, a test dollar and the company's account...");
const newKey = () => Keypair.random();
const [adminKey, clerkKey, anyoneKey] = [newKey(), newKey(), newKey()];
const [supplier, supplierNew, thief] = [newKey(), newKey(), newKey()];
await Promise.all(
  [adminKey, clerkKey, anyoneKey, supplier, supplierNew, thief].map((key) =>
    fund(key.publicKey()),
  ),
);
const [admin, clerk, anyone] = [keySigner(adminKey), keySigner(clerkKey), keySigner(anyoneKey)];
const dollar = new Asset("TESTUSD", anyone.address);
const [token, account] = await Promise.all([
  issue(anyone, dollar),
  openAccount("demo", admin, clerk.address, dollar),
  sendClassic(
    [supplier, supplierNew, thief].map((key) =>
      Operation.changeTrust({ asset: dollar, source: key.publicKey() }),
    ),
    [supplier, supplierNew, thief],
  ),
]);
await mint(anyone, token, account, 1_000n * UNIT);
const company = new Company({ root: "demo", account, token, admin, clerk });
console.log(`Account ${account} holds 1,000 TESTUSD\n`);

report(`The admin approves ${domain}`, "Approved", (await company.approve(domain)).hash);

await prove(domain, supplier, "The supplier's address is proven");
await link("Anyone may tell the account about it");
await wait();
await pay(supplier, "The clerk pays the supplier");

await pay(thief, "\"We have a new wallet\", says an email");
await prove(lookalike, thief, `The thief proves an address for ${lookalike}`);
await pay(thief, "It is a real proof, for a domain nobody approved");

await prove(domain, supplierNew, "The supplier really changes wallets");
await pay(supplier, "The old address stops at once");
await link("Anyone may tell the account about the new one");
await pay(supplierNew, "The new address has to wait");
await wait();
await pay(supplierNew, "The clerk pays the new address");

await prove(domain, "none", "The supplier stops all payments");
await pay(supplierNew, "Nothing can be paid until a new address is proven");

/** Signs a domain's records with the test root and has the registry check them. */
async function prove(name: string, owner: Keypair | "none", step: string) {
  const published = owner === "none" ? owner : owner.publicKey();
  const { hash } = await submitProof("demo", anyone, signTestChain(name, published));
  report(step, "Proven", hash);
}

async function link(step: string) {
  report(step, "Linked", (await company.link(anyone, domain)).hash);
}

async function pay(to: Keypair, step: string) {
  const payment = await company.pay(to.publicKey(), AMOUNT);
  const outcome = payment.allowed ? "Paid 100 TESTUSD" : `Refused: ${payment.reason}`;
  report(step, outcome, payment.hash ?? "not sent");
}

async function wait() {
  const seconds = Number(deployment.waitingPeriod);
  console.log(`Waiting ${seconds} seconds, the time to notice a mistake...`);
  await sleep((seconds + 10) * 1000);
}
