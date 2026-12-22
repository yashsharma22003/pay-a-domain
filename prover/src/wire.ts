/** DNS message encoding and decoding (RFC 1035, RFC 4034). */

export const TYPE = { CNAME: 5, TXT: 16, DS: 43, RRSIG: 46, DNSKEY: 48 } as const;
const TYPE_OPT = 41;

export interface Rr {
  /** Lowercase, without a trailing dot. The root is "". */
  name: string;
  type: number;
  class: number;
  data: Buffer;
}

export interface Rrsig {
  typeCovered: number;
  algorithm: number;
  labels: number;
  originalTtl: number;
  expiration: number;
  inception: number;
  keyTag: number;
  signer: string;
  signature: Buffer;
}

export function labelCount(name: string): number {
  return name === "" ? 0 : name.split(".").length;
}

export function encodeName(name: string): Buffer {
  const labels = name === "" ? [] : name.split(".");
  const parts = labels.map((label) => {
    const bytes = Buffer.from(label, "latin1");
    if (bytes.length === 0 || bytes.length > 63) throw new Error(`invalid name: ${name}`);
    return Buffer.concat([Buffer.from([bytes.length]), bytes]);
  });
  const wire = Buffer.concat([...parts, Buffer.from([0])]);
  if (wire.length > 255) throw new Error(`name too long: ${name}`);
  return wire;
}

/** A query for one record set, asking for its DNSSEC signatures. */
export function encodeQuery(name: string, type: number): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x0110, 2); // Recursion desired, checking disabled.
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(1, 10);
  const question = Buffer.alloc(4);
  question.writeUInt16BE(type, 0);
  question.writeUInt16BE(1, 2);
  const opt = Buffer.alloc(11);
  opt.writeUInt16BE(TYPE_OPT, 1);
  opt.writeUInt16BE(4096, 3);
  opt.writeUInt16BE(0x8000, 7); // DNSSEC OK
  return Buffer.concat([header, encodeName(name), question, opt]);
}

function readName(message: Buffer, start: number): { name: string; next: number } {
  const labels: string[] = [];
  let at = start;
  let next: number | undefined;
  for (;;) {
    const length = message.readUInt8(at);
    if (length >= 0xc0) {
      const target = message.readUInt16BE(at) & 0x3fff;
      next ??= at + 2;
      // Pointers must go backwards, so this always ends.
      if (target >= at) throw new Error("bad compression pointer");
      at = target;
      continue;
    }
    if (length > 63) throw new Error("bad label");
    at += 1;
    if (length === 0) break;
    if (at + length > message.length) throw new Error("truncated name");
    const label = message.toString("latin1", at, at + length);
    if (label.includes(".")) throw new Error("dot inside a label");
    labels.push(label.replace(/[A-Z]/g, (c) => c.toLowerCase()));
    if (labels.length > 127) throw new Error("name too long");
    at += length;
  }
  return { name: labels.join("."), next: next ?? at };
}

export function decodeAnswers(message: Buffer): { rcode: number; answers: Rr[] } {
  const flags = message.readUInt16BE(2);
  if ((flags & 0x8000) === 0) throw new Error("not a DNS response");
  if ((flags & 0x0200) !== 0) throw new Error("truncated DNS response");
  let at = 12;
  for (let i = message.readUInt16BE(4); i > 0; i--) at = readName(message, at).next + 4;
  const answers: Rr[] = [];
  for (let i = message.readUInt16BE(6); i > 0; i--) {
    const { name, next } = readName(message, at);
    const length = message.readUInt16BE(next + 8);
    const start = next + 10;
    if (start + length > message.length) throw new Error("truncated record");
    answers.push({
      name,
      type: message.readUInt16BE(next),
      class: message.readUInt16BE(next + 2),
      data: Buffer.from(message.subarray(start, start + length)),
    });
    at = start + length;
  }
  return { rcode: flags & 0xf, answers };
}

export function decodeRrsig(data: Buffer): Rrsig {
  const { name, next } = readName(data, 18);
  return {
    typeCovered: data.readUInt16BE(0),
    algorithm: data.readUInt8(2),
    labels: data.readUInt8(3),
    originalTtl: data.readUInt32BE(4),
    expiration: data.readUInt32BE(8),
    inception: data.readUInt32BE(12),
    keyTag: data.readUInt16BE(16),
    signer: name,
    signature: data.subarray(next),
  };
}

/** RFC 4034 appendix B. */
export function keyTag(dnskey: Buffer): number {
  let sum = 0;
  dnskey.forEach((byte, i) => (sum += i % 2 === 0 ? byte << 8 : byte));
  return (sum + (sum >>> 16)) & 0xffff;
}

/**
 * The bytes a signature covers: RRSIG data without the signature, then each
 * record in canonical form and order (RFC 4034 sections 3.1.8.1 and 6).
 * DNSKEY, DS and TXT data contain no names, so they are used unchanged.
 */
export function signingOrder(name: string, type: number, rrsig: Rrsig, data: Buffer[]): Buffer {
  const header = Buffer.alloc(18);
  header.writeUInt16BE(rrsig.typeCovered, 0);
  header.writeUInt8(rrsig.algorithm, 2);
  header.writeUInt8(rrsig.labels, 3);
  header.writeUInt32BE(rrsig.originalTtl, 4);
  header.writeUInt32BE(rrsig.expiration, 8);
  header.writeUInt32BE(rrsig.inception, 12);
  header.writeUInt16BE(rrsig.keyTag, 16);
  const owner = encodeName(name);
  const sorted = [...data].sort(Buffer.compare);
  const unique = sorted.filter((d, i) => i === 0 || !d.equals(sorted[i - 1]!));
  const records = unique.map((d) => {
    const fixed = Buffer.alloc(10);
    fixed.writeUInt16BE(type, 0);
    fixed.writeUInt16BE(1, 2);
    fixed.writeUInt32BE(rrsig.originalTtl, 4);
    fixed.writeUInt16BE(d.length, 8);
    return Buffer.concat([owner, fixed, d]);
  });
  return Buffer.concat([header, encodeName(rrsig.signer), ...records]);
}
