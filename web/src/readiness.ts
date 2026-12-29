/** Whether a real domain could be paid, and what is missing if not. */
import { previewKeys, previewProof, type ProofError, resolve, type SignedStep } from "client";
import {
  ChainError,
  fetchPaymentStep,
  fetchZoneSteps,
  hasStrayCharacters,
  publishedAddress,
} from "prover";
import { ask, unixTime } from "./dns.ts";

export type Readiness =
  /** Its DNS is not signed, or there is no such domain. */
  | { status: "unsigned" }
  /** Signed, but in a way the contract does not accept. */
  | { status: "unsupported"; by: "ending" | "domain" }
  | { status: "broken"; problem: string }
  /** Everything up to the payment record is fine. */
  | { status: "no record" }
  | { status: "bad record"; problem: string }
  /** `behind`: DNS gave an earlier record, and this address is from the newer one on Stellar. */
  | { status: "ready"; address: string; behind?: boolean };

const RECORD_PROBLEMS: Partial<Record<ProofError, string>> = {
  InvalidPayment: "It does not follow the format.",
  UnknownField: "It has a field that is not part of the format.",
  UnknownNetwork: "Its network must be testnet or public.",
  InvalidAddress: "Its address is not a valid Stellar address.",
  DuplicatePayment: "There is more than one record for the same network.",
  NoPayment: "It has no record for testnet.",
};

/**
 * Fetches the domain's signatures and has contracts on testnet check them now.
 * Sends no transaction, so it needs no wallet.
 */
export async function readinessOf(domain: string): Promise<Readiness> {
  const now = unixTime();
  let zone;
  try {
    zone = await fetchZoneSteps(domain, ask, now);
  } catch (error) {
    return explain(error, domain);
  }
  const [keysRefused, record] = await Promise.all([
    previewKeys(zone.sets),
    fetchPaymentStep(domain, zone.keyTags, ask, now).catch((error: unknown) => {
      if (error instanceof ChainError) return error;
      throw error;
    }),
  ]);
  if (keysRefused === "UnsupportedRsaKey" || keysRefused === "UnsupportedAlgorithm") {
    return { status: "unsupported", by: refusedSigner(zone.sets) };
  }
  if (keysRefused !== undefined) return { status: "broken", problem: keysRefused };
  if (record instanceof ChainError) {
    return record.kind === "missing"
      ? { status: "no record" }
      : { status: "bad record", problem: record.message };
  }

  const steps = [...zone.sets, record];
  const refused = await previewProof("real", steps);
  if (refused === "OlderThanCurrent") {
    const newest = await resolve("real", domain);
    return { status: "ready", address: newest?.address ?? "none", behind: true };
  }
  if (refused !== undefined) {
    const problem =
      refused === "InvalidPayment" && hasStrayCharacters(steps)
        ? "There is a space, tab or quotation mark before or after its text, which the DNS provider may not show. Clear the field and type or paste the text again."
        : (RECORD_PROBLEMS[refused] ?? refused);
    return { status: "bad record", problem };
  }
  return { status: "ready", address: publishedAddress(steps) ?? "none" };
}

function explain(error: unknown, domain: string): Readiness {
  if (!(error instanceof ChainError)) throw error;
  // The parent signs the domain's DS set. Everything before that is the ending's too.
  const own = error.owner === domain && error.type === "DNSKEY";
  if (error.kind === "unsupported") return { status: "unsupported", by: own ? "domain" : "ending" };
  if (error.kind === "missing" && error.owner === domain) return { status: "unsigned" };
  if (error.kind === "missing") return { status: "unsupported", by: "ending" };
  return { status: "broken", problem: error.message };
}

/** Step of a proof that the domain signs with its own key. */
const DOMAIN_KEYS = 4;
const RSA = 8;
/** The sizes in crates/dnssec/src/rsa.rs. */
const RSA_BITS = [1024, 1280, 1536, 2048, 2560, 3072, 4096];

/** Whose key the contract refused. An RSA signature is as long as its key. */
function refusedSigner(steps: SignedStep[]): "ending" | "domain" {
  const refused = steps.findIndex(({ data, signature }) => {
    const algorithm = parseInt(data.slice(4, 6), 16);
    return algorithm === RSA && !RSA_BITS.includes(signature.length * 4);
  });
  return refused === DOMAIN_KEYS ? "domain" : "ending";
}
