/**
 * Proves a domain again, so that its address does not expire. Anyone may
 * submit a proof, so this creates a wallet for each run and needs no secrets.
 *
 * Usage: npm run renew -w demo -- <domain>
 *        npm run renew -w demo -- <name>.test <address>
 *
 * A `.test` domain is signed here with the public test keys. Any other domain
 * is read from live DNS and proven on the real registry.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { fund, keySigner, prove, type Root, type SignedStep } from "client";
import { DEFAULT_RESOLVER, dohLookup, fetchChain, parseZone } from "prover";
import { signTestChain } from "./testchain.ts";

const [name, address] = process.argv.slice(2);
if (name === undefined) throw new Error("Usage: npm run renew -w demo -- <domain> [test address]");
const domain = parseZone(name);

let root: Root = "real";
let steps: SignedStep[];
if (domain.endsWith(".test")) {
  if (address === undefined) throw new Error("A test domain needs the address to publish");
  root = "demo";
  steps = signTestChain(domain, address);
} else {
  const lookup = dohLookup(process.env.DNS_RESOLVER ?? DEFAULT_RESOLVER);
  steps = (await fetchChain(domain, lookup, Math.floor(Date.now() / 1000))).sets;
}

const wallet = Keypair.random();
await fund(wallet.publicKey());
const { hash } = await prove(root, keySigner(wallet), steps);
console.log(`${domain} proven on the ${root} registry`);
console.log(`https://stellar.expert/explorer/testnet/tx/${hash}`);
