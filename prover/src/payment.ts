/**
 * Reads a fetched proof, only to show it or to decide whether it is worth
 * sending. The registry reads the records itself and does not trust this.
 */

/** A signed set as hex: RRSIG data without the signature, then the records. */
type Signed = { data: string };

/**
 * The address a payment record names for a network, or "none". Undefined if it
 * has no record for that network.
 */
export function publishedAddress(steps: Signed[], network = "testnet"): string | undefined {
  const text = Buffer.from(steps.at(-1)?.data ?? "", "hex").toString("latin1");
  const record = text.split("v=sp1").find((part) => new RegExp(`net=${network}\\b`).test(part));
  return /addr=([GC][A-Z2-7]{55}|none)/.exec(record ?? "")?.[1];
}

/**
 * Whether spaces, tabs or quotes surround the record's text. They often come
 * along when it is copied, many DNS pages do not show them, and the registry
 * refuses the record because of them.
 */
export function hasStrayCharacters(steps: Signed[]): boolean {
  const text = Buffer.from(steps.at(-1)?.data ?? "", "hex").toString("latin1");
  return /[ \t\r\n"']v=sp1;/.test(text) || /addr=(?:[GC][A-Z2-7]{55}|none)[ \t\r\n"']/.test(text);
}

/** Unix time at which the domain signed its payment record. */
export function signedAt(steps: Signed[]): number {
  const INCEPTION = 12; // offset in RRSIG data
  return Buffer.from(steps.at(-1)!.data, "hex").readUInt32BE(INCEPTION);
}

/** Unix time at which the first signature of a chain expires. */
export function expiresAt(steps: Signed[]): number {
  const EXPIRATION = 8; // offset in RRSIG data
  return Math.min(...steps.map(({ data }) => Buffer.from(data, "hex").readUInt32BE(EXPIRATION)));
}
