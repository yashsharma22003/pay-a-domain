/** Reads what a domain publishes, straight from public DNS. */
import type { Root, SignedStep } from "client";
import { ChainError, dohLookup, fetchChain, type Lookup as Ask, publishedAddress } from "prover";

/** The app trusts only the DNS root key, so only real domains can be paid. */
export const ROOT: Root = "real";

/**
 * Two public resolvers, in case one does not answer. Neither is trusted: a
 * wrong answer has no valid signatures.
 */
const RESOLVERS = ["https://dns.google/dns-query", "https://cloudflare-dns.com/dns-query"];

export const ask: Ask = async (name, type) => {
  let failure: unknown;
  for (const resolver of RESOLVERS) {
    try {
      return await dohLookup(resolver)(name, type);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
};

/** What a domain's DNS says at the moment. */
export type Lookup =
  | { status: "published"; address: string; steps: SignedStep[] }
  | { status: "stopped"; steps: SignedStep[] }
  | { status: "unsigned" | "no record" };

export async function lookUp(domain: string): Promise<Lookup> {
  try {
    const { sets } = await fetchChain(domain, ask, unixTime());
    const address = publishedAddress(sets);
    if (address === undefined) return { status: "no record" };
    return address === "none"
      ? { status: "stopped", steps: sets }
      : { status: "published", address, steps: sets };
  } catch (error) {
    if (!(error instanceof ChainError)) throw error;
    return { status: error.type === "TXT" ? "no record" : "unsigned" };
  }
}

export const unixTime = () => Math.floor(Date.now() / 1000);
