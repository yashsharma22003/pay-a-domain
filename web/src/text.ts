import { Networks, StrKey } from "@stellar/stellar-sdk";
import { type Reason, UNIT, USDC } from "client";

/** Checks the checksum too, so that a mistyped address is caught. */
export const isAddress = (text: string) =>
  StrKey.isValidEd25519PublicKey(text) || StrKey.isValidContract(text);
/** A wallet with a key of its own, not a contract. */
export const isPersonal = (address: string) => StrKey.isValidEd25519PublicKey(address);
export const isDomain = (text: string) => /^[a-z0-9-]{1,63}\.[a-z0-9-]{2,63}$/.test(text);

export const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
export const transactionUrl = (hash: string) =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = (id: string) =>
  `https://stellar.expert/explorer/testnet/contract/${id}`;

/** Accepts a pasted web address where a domain is wanted. */
export const cleaned = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");

const USDC_CONTRACT = USDC.contractId(Networks.TESTNET);

/** Accounts are opened with one of these two. */
export const currencyOf = (token: string) => (token === USDC_CONTRACT ? "USDC" : "XLM");

/** Two decimals, as on a cheque. Rounded down, so it never says too much. */
export const money = (amount: bigint) =>
  (Number(amount / (UNIT / 100n)) / 100).toLocaleString("en", { minimumFractionDigits: 0 });

/** From what a person typed. More decimals than cents are cut off. */
export const units = (amount: number) => BigInt(Math.round(amount * 100)) * (UNIT / 100n);

const DATE = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const when = (date: Date) => DATE.format(date);

/** What went wrong, for the person who has to do something about it. */
export function explain(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  // The Stellar SDK reports a request that got no answer as an AxiosError
  // without a response.
  const unanswered = cause.name === "AxiosError" && !("response" in cause && cause.response);
  if (unanswered || cause.name === "TypeError" || cause.name === "TimeoutError") {
    return "Could not reach the network. Check your connection and try again.";
  }
  if (/^Account not found/.test(cause.message)) {
    return "Your wallet has no test XLM yet, which it needs for network fees. Get some first.";
  }
  if (/resulting balance is not within the allowed range|balance is not sufficient/.test(cause.message)) {
    return "There is not enough money for this.";
  }
  if (/trustline entry is missing/.test(cause.message)) {
    return "The receiving wallet does not accept this currency yet. Its owner has to allow it first.";
  }
  // OlderThanCurrent, from the registry
  if (/Error\(Contract, #53\)/.test(cause.message)) {
    return "Stellar already has a newer record of this domain. DNS can lag behind by an hour.";
  }
  // The first line says what happened. The rest is a log for developers.
  return cause.message.split("\n")[0]!;
}

/** The time left, in one unit: "45 seconds", "3 hours". */
export function duration(milliseconds: number): string {
  const seconds = Math.ceil(milliseconds / 1000);
  const [size, unit] =
    seconds > 172_800 ? [86_400, "day"] : seconds > 7200 ? [3600, "hour"] : seconds > 120 ? [60, "minute"] : [1, "second"];
  const count = Math.ceil(seconds / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** Why the account refused, for the person who tried to pay. */
export const REFUSALS: Record<Reason, string> = {
  UnknownRecipient: "This address does not belong to any domain the company approved.",
  AddressChanged: "The supplier’s domain now publishes a different address.",
  NoCurrentAddress: "The supplier’s domain has no valid address right now.",
  TooEarly: "This address is new. The waiting period is not over yet.",
  DomainNotApproved: "The company has not approved this domain.",
  SpendingLimitExceeded: "This goes over what the company’s clerks can pay in a day.",
};

/** Finds an approved name that a new one could be mistaken for. */
export function lookalikeOf(domain: string, known: string[]): string | undefined {
  return known.find((name) => name !== domain && distance(name, domain) <= 2);
}

/** How many letters must be added, removed or replaced (Levenshtein). */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const [i, letter] of [...a].entries()) {
    const next = [i + 1];
    for (const [j, other] of [...b].entries()) {
      next.push(Math.min(row[j]! + (letter === other ? 0 : 1), row[j + 1]! + 1, next[j]! + 1));
    }
    row = next;
  }
  return row.at(-1)!;
}
