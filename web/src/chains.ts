/** Where a domain's signed DNS records come from. */
import type { Root, SignedStep } from "client";
import { ChainError, dohLookup, fetchChain } from "prover";
import testchainUrl from "../../target/wasm32-unknown-unknown/release/testchain.wasm?url";

const RESOLVER = "https://dns.google/dns-query";
const THIRTY_DAYS = 30 * 24 * 60 * 60;

/** What a domain's DNS says at the moment. */
export type Lookup =
  | { status: "published"; address: string; steps: SignedStep[] }
  | { status: "stopped"; steps: SignedStep[] }
  | { status: "unsigned" | "no record" };

/** Domains whose records this page signs itself, with public test keys. */
export type TestDomains = Record<string, string>;

/** No public domain can end in `.test`. */
export const isTestDomain = (domain: string) => domain.endsWith(".test");

export async function lookUp(root: Root, domain: string, test: TestDomains): Promise<Lookup> {
  if (root === "real" || !isTestDomain(domain)) return lookUpReal(domain);
  const published = test[domain];
  if (published === undefined) return { status: "no record" };
  const steps = await signTestChain(domain, published);
  return published === "none"
    ? { status: "stopped", steps }
    : { status: "published", address: published, steps };
}

async function lookUpReal(domain: string): Promise<Lookup> {
  try {
    const { sets } = await fetchChain(domain, dohLookup(RESOLVER), unixTime());
    const address = publishedAddress(sets.at(-1)!.data);
    return address === "none"
      ? { status: "stopped", steps: sets }
      : { status: "published", address, steps: sets };
  } catch (error) {
    if (!(error instanceof ChainError)) throw error;
    return { status: error.type === "TXT" ? "no record" : "unsigned" };
  }
}

/**
 * The address in a payment record, only to show it before the proof is sent.
 * The registry reads the record itself.
 */
function publishedAddress(data: string): string {
  const text = String.fromCharCode(...(data.match(/../g) ?? []).map((b) => parseInt(b, 16)));
  return /addr=(G[A-Z2-7]{55}|C[A-Z2-7]{55}|none)/.exec(text)?.[1] ?? "none";
}

interface TestSigner {
  memory: WebAssembly.Memory;
  buffer(length: number): number;
  sign_chain(): number;
}
let testSigner: Promise<TestSigner> | undefined;

/** Runs crates/testchain, the same code that signs chains for the tests. */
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

const unixTime = () => Math.floor(Date.now() / 1000);
