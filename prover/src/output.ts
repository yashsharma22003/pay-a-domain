import type { Chain } from "./chain.ts";

/** The JSON file the prover writes and the Rust tests read. */
export function toJson(chain: Chain, resolver: string, now: number): string {
  const output = {
    format: 1,
    capturedAt: now,
    capturedAtUtc: new Date(now * 1000).toISOString(),
    resolver,
    ...chain,
  };
  return JSON.stringify(output, null, 2) + "\n";
}

export function unixTime(): number {
  return Math.floor(Date.now() / 1000);
}
