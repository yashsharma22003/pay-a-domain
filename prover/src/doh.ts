import { decodeAnswers, encodeQuery, type Rr } from "./wire.ts";

export const DEFAULT_RESOLVER = "https://cloudflare-dns.com/dns-query";

/** Looks up one record set. Tests supply their own. */
export type Lookup = (name: string, type: number) => Promise<Rr[]>;

/**
 * DNS over HTTPS (RFC 8484). Uses GET, because a browser would ask the
 * resolver for permission before a POST, and not every resolver answers.
 */
export function dohLookup(resolver: string): Lookup {
  return async (name, type) => {
    const label = `${name || "."} type ${type}`;
    const url = new URL(resolver);
    url.searchParams.set("dns", base64Url(encodeQuery(name, type)));
    const response = await fetchTwice(url);
    if (!response.ok) throw new Error(`${label}: resolver returned HTTP ${response.status}`);
    const { rcode, answers } = decodeAnswers(Buffer.from(await response.arrayBuffer()));
    // 3 means that the name does not exist, so it has no records either.
    if (rcode !== 0 && rcode !== 3) throw new Error(`${label}: resolver returned DNS error ${rcode}`);
    return answers;
  };
}

/** Without the "base64url" encoding, which Buffer has only in Node. */
function base64Url(data: Buffer): string {
  return data.toString("base64").replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * Public resolvers drop a request now and then, so one failure is not final.
 * Without "no-store", a browser repeats an old answer after the record changed.
 */
async function fetchTwice(url: URL): Promise<Response> {
  const attempt = () =>
    fetch(url, {
      cache: "no-store",
      headers: { accept: "application/dns-message" },
      signal: AbortSignal.timeout(15_000),
    });
  const first = await attempt().catch(() => undefined);
  return first?.ok ? first : attempt();
}
