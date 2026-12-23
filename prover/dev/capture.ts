/**
 * Development only, and not part of the build: captures a chain that ends at a
 * TXT name other than `_stellar-pay`, because no public domain has that yet.
 *
 * Usage: npm run capture -- <domain> <label> <file> [resolver]
 */
import { writeFileSync } from "node:fs";
import { fetchZoneSteps, parseZone, pickSet } from "../src/chain.ts";
import { DEFAULT_RESOLVER, dohLookup } from "../src/doh.ts";
import { toJson, unixTime } from "../src/output.ts";
import { TYPE } from "../src/wire.ts";

const [domain, label, file, resolver = DEFAULT_RESOLVER] = process.argv.slice(2);
if (domain === undefined || label === undefined || file === undefined) {
  throw new Error("Usage: npm run capture -- <domain> <label> <file> [resolver]");
}
const zone = parseZone(domain);
const txtName = `${label}.${zone}`;
const lookup = dohLookup(resolver);
const now = unixTime();
const [steps, txt] = await Promise.all([
  fetchZoneSteps(zone, lookup, now),
  lookup(txtName, TYPE.TXT),
]);
const last = pickSet(txt, txtName, "TXT", zone, steps.keyTags, now);
writeFileSync(file, toJson({ zone, txtName, sets: [...steps.sets, last] }, resolver, now));
