/**
 * Keeps the registry in step with DNS. A contract cannot see DNS, so after a
 * supplier changes its record, someone has to submit the new one.
 *
 * The watcher needs no permission and nobody has to trust it: anyone may
 * submit a proof, and the registry checks it. If it stops, the last proofs stay
 * valid until they expire.
 */
import {
  type Binding,
  link,
  prove,
  type Receipt,
  resolve,
  type Root,
  type SignedStep,
  type Signer,
} from "client";
import { expiresAt, publishedAddress } from "prover";

const HOUR = 60 * 60;
const LONGEST_BINDING = 7 * 24 * HOUR;
/**
 * Some DNS providers sign only a day ahead. This leaves most of that day for a
 * scheduled run that comes late, without proving the domain at every run.
 */
const RENEW_BELOW = 18 * HOUR;

/** What DNS and the registry say about a domain, or why that is not known. */
type Look = { steps: SignedStep[]; current: Binding | undefined } | { error: unknown };

/** Fetches a domain's signed chain. */
export type Source = (domain: string) => Promise<SignedStep[]>;

export type Outcome =
  | { domain: string; did: "proved" | "linked"; why: string; hash: string }
  | { domain: string; did: "nothing"; why: string }
  | { domain: string; did: "failed"; why: string };

export interface WatcherInit {
  root: Root;
  sender: Signer;
  source: Source;
  /** A company account to tell about each address. */
  account?: string | undefined;
}

/**
 * Why a chain is worth submitting, if it is. `sent` is the last address this
 * watcher submitted: the registry does not say that a domain stopped payments.
 */
export function whyProve(
  published: { address: string; expiresAt: number },
  current: Binding | undefined,
  sent: string | undefined,
  now: number,
): string | undefined {
  const { address } = published;
  if (address === "none") return sent === "none" && !current ? undefined : "payments stopped";
  if (current === undefined) return "no valid proof yet";
  if (address !== current.address) return "new address";
  const ends = current.expiresAt.getTime() / 1000;
  const longer = Math.min(published.expiresAt, now + LONGEST_BINDING) - ends;
  return ends - now < RENEW_BELOW && longer > HOUR ? "proof runs out soon" : undefined;
}

export class Watcher {
  readonly #init: WatcherInit;
  /** What this watcher has submitted, and told the account, by domain. */
  readonly #sent = new Map<string, string>();
  readonly #linked = new Map<string, string>();

  constructor(init: WatcherInit) {
    this.#init = init;
  }

  /** Looks at every domain once. One that fails does not hold up the others. */
  async *round(domains: string[]): AsyncGenerator<Outcome> {
    const looking = domains.map((domain) => this.#look(domain));
    // One wallet sends everything, so it must do so in turn.
    for (const [i, look] of looking.entries()) {
      const domain = domains[i]!;
      try {
        yield* this.#update(domain, await look);
      } catch (error) {
        yield { domain, did: "failed", why: firstLine(error) };
      }
    }
  }

  /** Never rejects, so that no failure goes unhandled while others are sent. */
  async #look(domain: string): Promise<Look> {
    try {
      const { root, source } = this.#init;
      const [steps, current] = await Promise.all([source(domain), resolve(root, domain)]);
      return { steps, current };
    } catch (error) {
      return { error };
    }
  }

  async *#update(domain: string, look: Look): AsyncGenerator<Outcome> {
    if ("error" in look) throw look.error;
    const { root, sender, account } = this.#init;
    const { steps, current } = look;
    const address = publishedAddress(steps);
    if (address === undefined) throw new Error("no payment record for testnet");

    const published = { address, expiresAt: expiresAt(steps) };
    const why = whyProve(published, current, this.#sent.get(domain), Date.now() / 1000);
    const done = (did: "proved" | "linked", why: string, { hash }: Receipt) =>
      ({ domain, did, why, hash }) as const;
    if (why !== undefined) {
      const receipt = await prove(root, sender, steps);
      this.#sent.set(domain, address);
      yield done("proved", why, receipt);
    }
    const tell = address !== "none" && this.#linked.get(domain) !== address;
    if (account !== undefined && tell) {
      const receipt = await link(root, sender, account, domain);
      this.#linked.set(domain, address);
      yield done("linked", address, receipt);
    } else if (why === undefined) {
      yield { domain, did: "nothing", why: address };
    }
  }
}

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
