/**
 * Watches suppliers' DNS, submits every change to the registry on testnet and
 * warns when a supplier's address changes.
 * Creates a wallet for each run and needs no secrets.
 *
 * Usage: npm run watch -w demo -- [options] <domain>...
 *   --account C...   also tell this company account about each address, and
 *                    say in warnings when it can pay the new one
 *   --every <sec>    time between rounds, 120 if not given
 *   --once           stop after one round, and fail if a domain failed
 *
 * Set WEBHOOK to a web address to have warnings posted there too, as
 * {"text": "..."}. Chat tools such as Slack accept that.
 *
 * `acme.test=G...` stands for a test domain that publishes that address. It is
 * signed here with the public test keys and proven on the demo registry.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";
import { fund, keySigner } from "client";
import { DEFAULT_RESOLVER, dohLookup, fetchChain, parseZone } from "prover";
import { signTestChain } from "./testchain.ts";
import { type Source, warning, Watcher } from "./watcher.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    account: { type: "string" },
    every: { type: "string", default: "120" },
    once: { type: "boolean", default: false },
  },
});
const seconds = Number(values.every);
if (positionals.length === 0 || !(seconds >= 1)) {
  throw new Error("Usage: npm run watch -w demo -- [--account C...] [--every 120] [--once] <domain>...");
}

const lookup = dohLookup(process.env.DNS_RESOLVER ?? DEFAULT_RESOLVER);
const fromDns: Source = async (domain) =>
  (await fetchChain(domain, lookup, Math.floor(Date.now() / 1000))).sets;

const testAddresses = new Map<string, string>();
const realDomains: string[] = [];
for (const argument of positionals) {
  const [name, address] = argument.split("=");
  const domain = parseZone(name!);
  if (address !== undefined) testAddresses.set(domain, address);
  else realDomains.push(domain);
}

const wallet = Keypair.random();
await fund(wallet.publicKey());
const { account } = values;
const sender = keySigner(wallet);
const real = new Watcher({ root: "real", sender, account, source: fromDns });
const test = new Watcher({
  root: "demo",
  sender,
  account,
  source: async (domain) => signTestChain(domain, testAddresses.get(domain)!),
});

/** Warnings that the webhook has not accepted yet. */
let unsent: string[] = [];
async function post(webhook: string) {
  const texts = unsent;
  unsent = [];
  for (const text of texts) {
    try {
      const response = await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
    } catch (error) {
      unsent.push(text);
      process.exitCode = 1;
      console.error(`The webhook did not take a warning: ${error}. Trying again next round.`);
    }
  }
}

const show = { proved: "Proven", linked: "Linked", nothing: "Up to date", failed: "Failed" };
/** What was last printed for a domain, so that a quiet hour prints nothing. */
const printed = new Map<string, string>();
do {
  for (const [watcher, domains] of [[real, realDomains], [test, [...testAddresses.keys()]]] as const) {
    for await (const outcome of watcher.round([...domains])) {
      if (outcome.did === "warned") {
        const text = warning(outcome.domain, outcome.change);
        console.log(`${new Date().toISOString()}  WARNING     ${text}`);
        unsent.push(text);
        continue;
      }
      const { domain, did, why } = outcome;
      const line = `${show[did].padEnd(12)}${domain}: ${why}`;
      if (did === "failed") process.exitCode = 1;
      if (printed.get(domain) === line) continue;
      printed.set(domain, line);
      console.log(`${new Date().toISOString()}  ${line}`);
      if ("hash" in outcome) {
        console.log(`${" ".repeat(26)}https://stellar.expert/explorer/testnet/tx/${outcome.hash}`);
      }
    }
  }
  if (process.env.WEBHOOK) await post(process.env.WEBHOOK);
  if (!values.once) await sleep(seconds * 1000);
} while (!values.once);
