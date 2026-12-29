/**
 * Keeps the registry in step with DNS. A contract cannot see DNS, so after a
 * supplier changes its record, someone has to submit the new one.
 *
 * It also warns when a domain's address changes. If a thief changed it, the
 * company has until the end of the waiting period to stop paying the domain.
 *
 * The watcher needs no permission and nobody has to trust it: anyone may
 * submit a proof, and the registry checks it. If it stops, the last proofs stay
 * valid until they expire.
 */
import {
  type Binding,
  link,
  type Payee,
  payee,
  prove,
  type Reason,
  type Receipt,
  resolve,
  type Root,
  type SignedStep,
  type Signer,
} from "client";
import { expiresAt, publishedAddress, signedAt } from "prover";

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

/** An address that replaced another one, or that an account cannot pay yet. */
export interface Change {
  /** Missing if the watcher started after the change. */
  from?: string | undefined;
  to: string;
  /** Missing if no account was given, or if it has not approved the domain. */
  payableFrom?: Date | undefined;
}

export type Outcome =
  | { domain: string; did: "warned"; change: Change }
  | { domain: string; did: "proved" | "linked"; why: string; hash: string }
  | { domain: string; did: "nothing"; why: string }
  | { domain: string; did: "failed"; why: string };

export interface WatcherInit {
  root: Root;
  sender: Signer;
  source: Source;
  /** A company account to tell about each address. */
  account?: string | undefined;
  /** The calls to Stellar. Tests replace them. */
  stellar?: Stellar;
}

export interface Stellar {
  resolve(root: Root, domain: string): Promise<Binding | undefined>;
  prove(root: Root, sender: Signer, steps: SignedStep[]): Promise<Receipt>;
  link(sender: Signer, account: string, domain: string): Promise<Receipt>;
  payee(account: string, domain: string): Promise<Payee | Reason>;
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

/** What to tell a person about a change. */
export function warning(domain: string, { from, to, payableFrom }: Change): string {
  const what =
    from === undefined
      ? `${domain} has an address that is new to the account: ${to}.`
      : `${domain} changed its address from ${from} to ${to}.`;
  if (payableFrom === undefined) return what;
  const time = payableFrom.toISOString().slice(0, 19).replace("T", " ");
  const when =
    payableFrom.getTime() > Date.now() ? `can pay it from ${time} UTC` : "can already pay it";
  return (
    `${what} The account ${when}. ` +
    "If the supplier did not tell you about this, an admin should stop paying the domain now."
  );
}

export class Watcher {
  readonly #init: WatcherInit;
  readonly #stellar: Stellar;
  /** What this watcher has submitted, and told the account, by domain. */
  readonly #sent = new Map<string, string>();
  readonly #linked = new Map<string, string>();
  /** The last address of each domain that people know about. */
  readonly #known = new Map<string, string>();

  constructor(init: WatcherInit) {
    this.#init = init;
    this.#stellar = init.stellar ?? { resolve, prove, link, payee };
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
      const [steps, current] = await Promise.all([
        source(domain),
        this.#stellar.resolve(root, domain),
      ]);
      return { steps, current };
    } catch (error) {
      return { error };
    }
  }

  async *#update(domain: string, look: Look): AsyncGenerator<Outcome> {
    if ("error" in look) throw look.error;
    const { root, sender, account } = this.#init;
    const { steps, current } = look;
    // Anyone may have submitted a change, even one that DNS shows no longer.
    if (current !== undefined) yield* this.#compare(domain, current.address);
    // For an hour after a change, DNS can still give the record before it.
    const isOld = current !== undefined && signedAt(steps) * 1000 < current.signedAt.getTime();
    const address = isOld ? current.address : publishedAddress(steps);
    if (address === undefined) throw new Error("no payment record for testnet");

    const published = { address, expiresAt: expiresAt(steps) };
    const why = isOld
      ? undefined
      : whyProve(published, current, this.#sent.get(domain), Date.now() / 1000);
    const done = (did: "proved" | "linked", why: string, { hash }: Receipt) =>
      ({ domain, did, why, hash }) as const;
    if (why !== undefined) {
      const receipt = await this.#stellar.prove(root, sender, steps);
      this.#sent.set(domain, address);
      yield done("proved", why, receipt);
      if (address !== "none") yield* this.#compare(domain, address);
    }
    const tell = address !== "none" && this.#linked.get(domain) !== address;
    if (account !== undefined && tell) {
      if ((await this.#stellar.payee(account, domain)) === "DomainNotApproved") {
        yield { domain, did: "nothing", why: "the account has not approved it" };
        return;
      }
      const receipt = await this.#stellar.link(sender, account, domain);
      this.#linked.set(domain, address);
      yield done("linked", address, receipt);
    } else if (why === undefined) {
      yield { domain, did: "nothing", why: address };
    }
  }

  /** Warns if the address that the registry now holds is not the known one. */
  async *#compare(domain: string, address: string): AsyncGenerator<Outcome> {
    const from = this.#known.get(domain);
    if (from === address) return;
    const { root, account } = this.#init;
    const state = account && (await this.#stellar.payee(account, domain));
    const payableFrom = typeof state === "object" ? state.payableFrom : undefined;
    this.#known.set(domain, address);
    // On the first look there is nothing to compare with, only the waiting.
    const waiting = payableFrom !== undefined && payableFrom.getTime() > Date.now();
    if (from !== undefined || waiting) {
      yield { domain, did: "warned", change: { from, to: address, payableFrom } };
    }
  }
}

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0]!;
