/**
 * A company pays a supplier's domain on testnet, then faces the ways such a
 * payment usually goes wrong. Every step is a real transaction, refusals
 * included. Takes about five minutes.
 */
import { randomBytes } from "node:crypto";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import {
  Company,
  fundAll,
  issue,
  keySigner,
  mint,
  openAccount,
  prove as submitProof,
  sendClassic,
  UNIT,
} from "client";
import { report, wait } from "./progress.ts";
import { signTestChain } from "./testchain.ts";
import { warning, Watcher } from "./watcher.ts";

const AMOUNT = 100n * UNIT;

// Fresh names, so that every run starts with domains the registry has not seen.
const run = randomBytes(2).toString("hex");
const domain = `acme-${run}.test`;
const lookalike = `acrne-${run}.test`;

console.log("Creating wallets, a test dollar and the company's account...");
const newKey = () => Keypair.random();
const [adminKey, clerkKey, anyoneKey] = [newKey(), newKey(), newKey()];
const [supplier, supplierNew, thief] = [newKey(), newKey(), newKey()];
await fundAll(anyoneKey, adminKey, clerkKey, supplier, supplierNew, thief);
const [admin, clerk, anyone] = [keySigner(adminKey), keySigner(clerkKey), keySigner(anyoneKey)];
const dollar = new Asset("TESTUSD", anyone.address);
const [token, account] = await Promise.all([
  issue(anyone, dollar),
  openAccount("demo", admin, {
    clerks: [clerk.address],
    asset: dollar,
    dailyLimit: 500n * UNIT,
    waitingPeriod: "60",
  }),
  sendClassic(
    [supplier, supplierNew, thief].map((key) =>
      Operation.changeTrust({ asset: dollar, source: key.publicKey() }),
    ),
    [supplier, supplierNew, thief],
  ),
]);
await mint(anyone, token, account, 1_000n * UNIT);
const company = new Company({ account, token, admin, clerk });
console.log(`Account ${account} holds 1,000 TESTUSD\n`);

report(`The admin approves ${domain}`, "Approved", (await company.approve(domain)).hash);

await prove(domain, supplier, "The supplier's address is proven");
await link("Anyone may tell the account about it");
await wait();
await pay(supplier, "The clerk pays the supplier");

await pay(thief, "\"We have a new wallet\", says an email");
await prove(lookalike, thief, `The thief proves an address for ${lookalike}`);
await pay(thief, "It is a real proof, for a domain nobody approved");

const watcher = new Watcher({ root: "demo", sender: anyone, account, source: readRecord });
/** What the watcher finds in the domain's DNS. */
let published = supplier;
await watch(supplierNew, "The supplier really changes wallets. A watcher sees it");
await pay(supplier, "The old address stops at once");
await pay(supplierNew, "The new address has to wait");
await wait();
await pay(supplierNew, "The clerk pays the new address");

await prove(domain, "none", "The supplier stops all payments");
await pay(supplierNew, "Nothing can be paid until a new address is proven");

await watch(thief, "A thief gets into the supplier's DNS and publishes an address");
report("The admin saw the warning and stops the domain", "Removed", (await company.remove(domain)).hash);
await pay(thief, "The thief gets nothing, now or after the wait");

/** Signs a domain's records with the test root and has the registry check them. */
async function prove(name: string, owner: Keypair | "none", step: string) {
  const published = owner === "none" ? owner : owner.publicKey();
  const { hash } = await submitProof("demo", anyone, signTestChain(name, published));
  report(step, "Proven", hash);
}

/**
 * The watcher reads what the domain publishes, submits it if it is new, and
 * tells the account. `make watch` does the same for real domains.
 */
async function watch(owner: Keypair, step: string) {
  published = owner;
  for await (const outcome of watcher.round([domain])) {
    if (outcome.did === "warned") {
      console.log(`${"Warning".padEnd(27)}${warning(domain, outcome.change)}`);
      continue;
    }
    if (!("hash" in outcome)) throw new Error(`${outcome.did}: ${outcome.why}`);
    if (outcome.did === "proved") report(step, "Proven", outcome.hash);
    else report("It tells the account about the new address", "Linked", outcome.hash);
  }
}

async function readRecord(name: string) {
  return signTestChain(name, published.publicKey());
}

async function link(step: string) {
  report(step, "Linked", (await company.link(anyone, domain)).hash);
}

async function pay(to: Keypair, step: string) {
  const payment = await company.pay(to.publicKey(), AMOUNT);
  const outcome = payment.allowed ? "Paid 100 TESTUSD" : `Refused: ${payment.reason}`;
  report(step, outcome, payment.hash ?? "not sent");
}
