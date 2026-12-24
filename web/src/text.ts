import type { Reason } from "client";

export const isAddress = (text: string) => /^[GC][A-Z2-7]{55}$/.test(text);
export const isDomain = (text: string) => /^[a-z0-9-]{1,63}\.[a-z0-9-]{2,63}$/.test(text);

export const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
export const transactionUrl = (hash: string) =>
  `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = (id: string) =>
  `https://stellar.expert/explorer/testnet/contract/${id}`;

/** The time left, in one unit: "45 seconds", "3 hours". */
export function duration(milliseconds: number): string {
  const seconds = Math.ceil(milliseconds / 1000);
  const [size, unit] = seconds > 7200 ? [3600, "hour"] : seconds > 120 ? [60, "minute"] : [1, "second"];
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
  SpendingLimitExceeded: "This goes over the account’s limit of 500 a day.",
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
