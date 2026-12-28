/**
 * Pays a real domain on testnet: reads its record from live DNS, proves it on
 * the registry that trusts the DNS root key, and pays 100 test XLM to it.
 *
 * Usage: npm run live -w demo -- <domain>
 */
import { Asset, Keypair } from "@stellar/stellar-sdk";
import { Company, fundAll, keySigner, NETWORK, openAccount, prove, transfer, UNIT } from "client";
import { ChainError, DEFAULT_RESOLVER, dohLookup, fetchChain, parseZone } from "prover";
import { report, wait } from "./progress.ts";

const [name] = process.argv.slice(2);
if (name === undefined) throw new Error("Usage: npm run live -w demo -- <domain>");
const domain = parseZone(name);

// First, because without a record there is nothing to pay.
const lookup = dohLookup(process.env.DNS_RESOLVER ?? DEFAULT_RESOLVER);
const chain = await fetchChain(domain, lookup, Math.floor(Date.now() / 1000)).catch((error) => {
  if (!(error instanceof ChainError)) throw error;
  console.error(`${domain} cannot be paid. ${error.message}`);
  process.exit(1);
});

console.log("Creating wallets and the company's account...");
const [adminKey, clerkKey, anyoneKey] = [Keypair.random(), Keypair.random(), Keypair.random()];
await fundAll(anyoneKey, adminKey, clerkKey);
const [admin, clerk, anyone] = [keySigner(adminKey), keySigner(clerkKey), keySigner(anyoneKey)];
const token = Asset.native().contractId(NETWORK);
const account = await openAccount("real", admin, {
  clerks: [clerk.address],
  asset: Asset.native(),
  dailyLimit: 500n * UNIT,
});
await transfer(anyone, token, account, 1_000n * UNIT);
const company = new Company({ root: "real", account, token, admin, clerk });
console.log(`Account ${account} holds 1,000 XLM\n`);

report(`The admin approves ${domain}`, "Approved", (await company.approve(domain)).hash);
report("Its address is proven from the DNS root", "Proven", (await prove("real", anyone, chain.sets)).hash);
report("Anyone may tell the account about it", "Linked", (await company.link(anyone, domain)).hash);
const payee = await company.payee(domain);
if (typeof payee === "string") throw new Error(payee);
await wait();
const payment = await company.pay(payee.address, 100n * UNIT);
report(
  `The clerk pays ${payee.address}`,
  payment.allowed ? "Paid 100 XLM" : `Refused: ${payment.reason}`,
  payment.hash ?? "not sent",
);
