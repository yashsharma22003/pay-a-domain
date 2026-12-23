/**
 * A company pays a supplier's domain on testnet, then faces the ways such a
 * payment usually goes wrong. Every step is a real transaction, refusals
 * included. Takes about four minutes.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { Address, Asset, Keypair, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { errorCode, invoke, NETWORK, newWallet, send, sendClassic, sendRefused } from "./network.ts";
import { RULE } from "./smart-account.ts";
import { address, bytes, delegated, i128, list, struct, text, u32 } from "./values.ts";

const ROOT = new URL("../../", import.meta.url);
const deployed = JSON.parse(readFileSync(new URL("deployments/testnet.json", ROOT), "utf8"));
const registry: string = deployed.registries.demo;
const policy: string = deployed.payeePolicies.demo;
const waitingPeriod = Number(deployed.waitingPeriod);

/** From `Error` in contracts/payee-policy. */
const REASONS: Record<number, string> = {
  104: "DomainNotApproved",
  115: "UnknownRecipient",
  116: "NoCurrentAddress",
  117: "AddressChanged",
  118: "TooEarly",
};
const UNIT = 10_000_000n;
const AMOUNT = 100n * UNIT;

// Fresh names, so that every run starts with domains the registry has not seen.
const run = randomBytes(2).toString("hex");
const domain = `acme-${run}.test`;
const lookalike = `acrne-${run}.test`;

function report(step: string, outcome: string, tx: string) {
  console.log(`${outcome.padEnd(26)} ${step}\n${" ".repeat(27)}${explorer(tx)}`);
}
const explorer = (tx: string) => `https://stellar.expert/explorer/testnet/tx/${tx}`;

console.log("Creating wallets, a test dollar and the company's account...");
const [admin, clerk, anyone, supplier, supplierNew, thief] = await Promise.all(
  Array.from({ length: 6 }, newWallet),
) as [Keypair, Keypair, Keypair, Keypair, Keypair, Keypair];
const dollar = new Asset("TESTUSD", anyone.publicKey());
const holders = [supplier, supplierNew, thief];
const [{ result: tokenId }, { result: accountId }] = await Promise.all([
  send(anyone, Operation.createStellarAssetContract({ asset: dollar })),
  send(admin, newAccount()),
  sendClassic(
    holders.map((h) => Operation.changeTrust({ asset: dollar, source: h.publicKey() })),
    holders,
  ),
]);
const token = String(scValToNative(tokenId!));
const account = String(scValToNative(accountId!));
await invoke(anyone, {
  contract: token,
  method: "mint",
  args: [address(account), i128(1_000n * UNIT)],
});
console.log(`Account ${account} holds 1,000 TESTUSD\n`);

const approval = await invoke(
  admin,
  { contract: policy, method: "approve_domain", args: [address(account), text(domain)] },
  { account, rule: RULE.manageDomains },
);
report(`The admin approves ${domain}`, "Approved", approval.hash);

await prove(domain, supplier, "The supplier's address is proven");
await link("Anyone may tell the account about it");
await wait();
const first = await pay(supplier);
report("The clerk pays the supplier", "Paid 100 TESTUSD", first.hash);
const allowed = { resources: first.resources, recipient: supplier.publicKey() };

await refuse(thief, "\"We have a new wallet\", says an email");
await prove(lookalike, thief, `The thief proves an address for ${lookalike}`);
await refuse(thief, "It is a real proof, for a domain nobody approved");

await prove(domain, supplierNew, "The supplier really changes wallets");
await refuse(supplier, "The old address stops at once");
await link("Anyone may tell the account about the new one");
await refuse(supplierNew, "The new address has to wait");
await wait();
const second = await pay(supplierNew);
report("The clerk pays the new address", "Paid 100 TESTUSD", second.hash);

await prove(domain, "none", "The supplier stops all payments");
await refuse(supplierNew, "Nothing can be paid until a new address is proven");

function newAccount() {
  const contracts = struct({
    payee_policy: address(policy),
    spending_limit: address(deployed.spendingLimit),
    // Known before it exists: a Stellar asset has one contract per network.
    token: address(dollar.contractId(NETWORK)),
  });
  const limit = struct({ period_ledgers: u32(17_280), spending_limit: i128(500n * UNIT) });
  return Operation.createCustomContract({
    address: Address.fromString(admin.publicKey()),
    wasmHash: Buffer.from(deployed.accountWasmHash, "hex"),
    salt: randomBytes(32),
    constructorArgs: [
      list(delegated(admin.publicKey())),
      list(delegated(clerk.publicKey())),
      contracts,
      limit,
    ],
  });
}

/** Signs a domain's records with the test root and has the registry check them. */
async function prove(name: string, owner: Keypair | "none", step: string) {
  const published = owner === "none" ? owner : owner.publicKey();
  const args = ["run", "--quiet", "-p", "testchain", "--", "sign", name, published];
  const chain = JSON.parse(execFileSync("cargo", args, { cwd: ROOT, encoding: "utf8" }));
  const sets = chain.sets.map((set: { data: string; signature: string }) =>
    struct({
      data: bytes(Buffer.from(set.data, "hex")),
      signature: bytes(Buffer.from(set.signature, "hex")),
    }),
  );
  const { hash } = await invoke(anyone, {
    contract: registry,
    method: "prove",
    args: [xdr.ScVal.scvVec(sets)],
  });
  report(step, "Proven", hash);
}

async function link(step: string) {
  const args = [address(account), text(domain)];
  const { hash } = await invoke(anyone, { contract: policy, method: "link", args });
  report(step, "Linked", hash);
}

function payment(to: Keypair) {
  const args = [address(account), address(to.publicKey()), i128(AMOUNT)];
  return { contract: token, method: "transfer", args };
}

function pay(to: Keypair) {
  return invoke(clerk, payment(to), { account, rule: RULE.pay });
}

async function refuse(to: Keypair, step: string) {
  const acting = { account, rule: RULE.pay };
  const { hash, events } = await sendRefused(clerk, payment(to), acting, allowed, to.publicKey());
  const code = errorCode(events, policy);
  if (code === undefined) throw new Error(`${hash} failed for another reason`);
  report(step, `Refused: ${REASONS[code] ?? code}`, hash);
}

async function wait() {
  console.log(`Waiting ${waitingPeriod} seconds, the time to notice a mistake...`);
  await sleep((waitingPeriod + 10) * 1000);
}
