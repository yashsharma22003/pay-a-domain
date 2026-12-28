/**
 * In place of src/dns.ts: domains ending in `.test`, whose records come from
 * the test and are signed with the public test keys.
 */
import type { Root, SignedStep } from "client";
import testchainUrl from "../../../target/wasm32-unknown-unknown/release/testchain.wasm?url";

export const ROOT: Root = "demo";
const THIRTY_DAYS = 30 * 24 * 60 * 60;

export type Lookup =
  | { status: "published"; address: string; steps: SignedStep[] }
  | { status: "stopped"; steps: SignedStep[] }
  | { status: "unsigned" | "no record" };

/** What the test says that a domain publishes now. */
export async function lookUp(domain: string): Promise<Lookup> {
  const records: Record<string, string> = await (await fetch("./records.json")).json();
  const published = records[domain];
  if (published === undefined) return { status: "no record" };
  const steps = await signTestChain(domain, published);
  return published === "none"
    ? { status: "stopped", steps }
    : { status: "published", address: published, steps };
}

interface TestSigner {
  memory: WebAssembly.Memory;
  buffer(length: number): number;
  sign_chain(): number;
}
let testSigner: Promise<TestSigner> | undefined;

/** Runs crates/testchain, the same code that signs chains for the other tests. */
async function signTestChain(domain: string, address: string): Promise<SignedStep[]> {
  testSigner ??= WebAssembly.instantiateStreaming(fetch(testchainUrl)).then(
    ({ instance }) => instance.exports as unknown as TestSigner,
  );
  const { memory, buffer, sign_chain } = await testSigner;
  const input = new TextEncoder().encode(`${domain} ${address} ${unixTime()} ${THIRTY_DAYS}`);
  const start = buffer(input.length);
  new Uint8Array(memory.buffer, start, input.length).set(input);
  const length = sign_chain();
  const output = new Uint8Array(memory.buffer, buffer(length), length);
  return JSON.parse(new TextDecoder().decode(output)).sets;
}

export const unixTime = () => Math.floor(Date.now() / 1000);
