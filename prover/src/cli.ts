#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchChain } from "./chain.ts";
import { DEFAULT_RESOLVER, dohLookup } from "./doh.ts";
import { toJson, unixTime } from "./output.ts";

const USAGE = "Usage: prover <domain> [--resolver <DNS-over-HTTPS URL>] [--out <file>]";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      resolver: { type: "string", default: DEFAULT_RESOLVER },
      out: { type: "string" },
    },
  });
  const [domain, ...extra] = positionals;
  if (domain === undefined || extra.length > 0) throw new Error(USAGE);
  const now = unixTime();
  const json = toJson(await fetchChain(domain, dohLookup(values.resolver), now), values.resolver, now);
  if (values.out === undefined) process.stdout.write(json);
  else writeFileSync(values.out, json);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
