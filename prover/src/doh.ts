import { decodeAnswers, encodeQuery, type Rr } from "./wire.ts";

export const DEFAULT_RESOLVER = "https://cloudflare-dns.com/dns-query";

/** Looks up one record set. Tests supply their own. */
export type Lookup = (name: string, type: number) => Promise<Rr[]>;

/** DNS over HTTPS (RFC 8484). */
export function dohLookup(resolver: string): Lookup {
  return async (name, type) => {
    const label = `${name || "."} type ${type}`;
    const response = await fetch(resolver, {
      method: "POST",
      headers: {
        accept: "application/dns-message",
        "content-type": "application/dns-message",
      },
      body: new Uint8Array(encodeQuery(name, type)),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`${label}: resolver returned HTTP ${response.status}`);
    const { rcode, answers } = decodeAnswers(Buffer.from(await response.arrayBuffer()));
    if (rcode === 3) throw new Error(`${label}: name does not exist`);
    if (rcode !== 0) throw new Error(`${label}: resolver returned DNS error ${rcode}`);
    return answers;
  };
}
