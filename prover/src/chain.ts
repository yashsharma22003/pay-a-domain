import type { Lookup } from "./doh.ts";
import { decodeRrsig, keyTag, labelCount, signingOrder, TYPE, type Rr } from "./wire.ts";

/** IANA root key KSK-2024, the only root key the verifier trusts. */
const ROOT_KEY_TAG = 38696;
const SUPPORTED_ALGORITHMS = [8, 13, 15];
const DIGEST_SHA256 = 2;

export type SetType = "DNSKEY" | "DS" | "TXT";

/** One step of a proof, in the layout the `dnssec` crate reads. */
export interface SignedSet {
  name: string;
  type: SetType;
  /** RRSIG data without the signature, then the records, as hex. */
  data: string;
  signature: string;
}

export interface Chain {
  zone: string;
  txtName: string;
  sets: SignedSet[];
}

export interface ZoneSteps {
  sets: SignedSet[];
  /** Tags of the zone's own keys, which may sign its records. */
  keyTags: number[];
}

/** The domain's DNS has no usable proof. Says which record set is at fault. */
export class ChainError extends Error {
  readonly owner: string;
  readonly type: SetType;
  /** The set does not exist, or its signatures are of a kind the verifier does not know. */
  readonly kind: "missing" | "unsupported" | "unusable";

  constructor(owner: string, type: SetType, problem: string, kind: ChainError["kind"] = "unusable") {
    super(`${owner || "."} ${type}: ${problem}`);
    this.owner = owner;
    this.type = type;
    this.kind = kind;
  }
}

/**
 * Fetches the six signed sets that prove a domain's payment record.
 *
 * This only collects and orders data. It does not check any signature: the
 * verifier does, and does not trust this code.
 */
export async function fetchChain(domain: string, lookup: Lookup, now: number): Promise<Chain> {
  const zone = parseZone(domain);
  const { sets, keyTags } = await fetchZoneSteps(zone, lookup, now);
  const last = await fetchPaymentStep(zone, keyTags, lookup, now);
  return { zone, txtName: last.name, sets: [...sets, last] };
}

/** The last step: the payment record, signed by one of the zone's keys. */
export async function fetchPaymentStep(
  zone: string,
  keyTags: number[],
  lookup: Lookup,
  now: number,
): Promise<SignedSet> {
  const name = `_stellar-pay.${zone}`;
  return pickSet(await lookup(name, TYPE.TXT), name, "TXT", zone, keyTags, now);
}

/** Version 1 proves only zones directly below a top-level domain. */
export function parseZone(domain: string): string {
  const zone = domain.toLowerCase().replace(/\.$/, "");
  const label = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
  if (!new RegExp(`^${label}\\.${label}$`).test(zone)) {
    throw new Error(`"${domain}" is not a domain directly below a top-level domain`);
  }
  return zone;
}

/** Root keys, TLD DS, TLD keys, zone DS, zone keys. */
export async function fetchZoneSteps(
  zone: string,
  lookup: Lookup,
  now: number,
): Promise<ZoneSteps> {
  const tld = zone.slice(zone.indexOf(".") + 1);
  const [rootKeys, tldDs, tldKeys, zoneDs, zoneKeys] = await Promise.all([
    lookup("", TYPE.DNSKEY),
    lookup(tld, TYPE.DS),
    lookup(tld, TYPE.DNSKEY),
    lookup(zone, TYPE.DS),
    lookup(zone, TYPE.DNSKEY),
  ]);
  const keyTags = (rrs: Rr[], name: string) => dataOf(rrs, name, TYPE.DNSKEY).map(keyTag);
  const dsTags = (rrs: Rr[], name: string) =>
    dataOf(rrs, name, TYPE.DS)
      .filter((ds) => ds.readUInt8(3) === DIGEST_SHA256)
      .map((ds) => ds.readUInt16BE(0));
  return {
    sets: [
      pickSet(rootKeys, "", "DNSKEY", "", [ROOT_KEY_TAG], now),
      pickSet(tldDs, tld, "DS", "", keyTags(rootKeys, ""), now),
      pickSet(tldKeys, tld, "DNSKEY", tld, dsTags(tldDs, tld), now),
      pickSet(zoneDs, zone, "DS", tld, keyTags(tldKeys, tld), now),
      pickSet(zoneKeys, zone, "DNSKEY", zone, dsTags(zoneDs, zone), now),
    ],
    keyTags: keyTags(zoneKeys, zone),
  };
}

function dataOf(answers: Rr[], name: string, type: number): Buffer[] {
  return answers
    .filter((rr) => rr.name === name && rr.type === type && rr.class === 1)
    .map((rr) => rr.data);
}

/** Chooses a usable signature for a set and puts the set in signing order. */
export function pickSet(
  answers: Rr[],
  name: string,
  type: SetType,
  signer: string,
  keyTags: number[],
  now: number,
): SignedSet {
  const fail = (problem: string, kind?: ChainError["kind"]) =>
    new ChainError(name, type, problem, kind);
  if (dataOf(answers, name, TYPE.CNAME).length > 0) {
    throw fail("the name is a CNAME, which is not supported");
  }
  const data = dataOf(answers, name, TYPE[type]);
  if (data.length === 0) {
    const hint = type === "DS" ? " (no such domain, or it does not use DNSSEC)" : "";
    throw new ChainError(name, type, `no such record${hint}`, "missing");
  }
  const signatures = dataOf(answers, name, TYPE.RRSIG)
    .map(decodeRrsig)
    .filter((sig) => sig.typeCovered === TYPE[type]);
  if (signatures.length === 0) throw fail("not signed");

  const requirements: [string, (sig: (typeof signatures)[number]) => boolean][] = [
    [`signed by "${signer || "."}"`, (sig) => sig.signer === signer],
    ["from an exact name, not a wildcard", (sig) => sig.labels === labelCount(name)],
    ["made by a key the previous step proves", (sig) => keyTags.includes(sig.keyTag)],
    ["valid now", (sig) => sig.inception <= now && now <= sig.expiration],
  ];
  let usable = signatures.filter((sig) => SUPPORTED_ALGORITHMS.includes(sig.algorithm));
  if (usable.length === 0) {
    throw fail("no signature with a supported algorithm (8, 13 or 15)", "unsupported");
  }
  for (const [description, accepts] of requirements) {
    usable = usable.filter(accepts);
    if (usable.length === 0) throw fail(`no signature ${description}`);
  }
  const best = usable.reduce((a, b) => (b.expiration > a.expiration ? b : a));
  return {
    name,
    type,
    data: signingOrder(name, TYPE[type], best, data).toString("hex"),
    signature: best.signature.toString("hex"),
  };
}
