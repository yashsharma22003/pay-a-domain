/** Contract values. Structs and maps need their keys in sorted order. */
import { Address, nativeToScVal, StrKey, xdr } from "@stellar/stellar-sdk";

export const address = (id: string) => Address.fromString(id).toScVal();
export const text = (value: string) => xdr.ScVal.scvString(value);
export const symbol = (value: string) => xdr.ScVal.scvSymbol(value);
export const u32 = (value: number) => xdr.ScVal.scvU32(value);
export const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
export const bytes = (value: Uint8Array) => xdr.ScVal.scvBytes(value);
export const list = (...items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);

export function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const names = Object.keys(fields).sort();
  return xdr.ScVal.scvMap(
    names.map((name) => new xdr.ScMapEntry({ key: symbol(name), val: fields[name]! })),
  );
}

/** A map from contracts to values. The order is that of the raw IDs. */
export function contractMap(entries: Record<string, xdr.ScVal>): xdr.ScVal {
  const raw = (id: string) => toHex(StrKey.decodeContract(id));
  const ids = Object.keys(entries).sort((a, b) => (raw(a) < raw(b) ? -1 : 1));
  return xdr.ScVal.scvMap(ids.map((id) => new xdr.ScMapEntry({ key: address(id), val: entries[id]! })));
}

/** A G-account or contract that approves with its own signature. */
export const delegated = (signer: string) => list(symbol("Delegated"), address(signer));

/** Buffer exists only in Node. This code also runs in the browser. */
export const toHex = (data: Uint8Array) =>
  Array.from(data, (byte) => byte.toString(16).padStart(2, "0")).join("");
export const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
