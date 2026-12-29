/**
 * Approves a call in the name of a company's smart account.
 *
 * The person who sends it signs only the transaction itself, so any Stellar
 * wallet works. Two authorization entries connect that signature to the
 * account:
 *   1. The account's own entry says which rule applies and who approves.
 *      It holds no signature.
 *   2. An entry for the person covers the account's check of exactly this
 *      call. It is valid because the person's key signs the transaction.
 *
 * If more people have to approve, each of them signs an entry like the second
 * one beforehand. See proposal.ts.
 */
import {
  Address,
  buildAuthorizationEntryPreimage,
  hash,
  StrKey,
  xdr,
} from "@stellar/stellar-sdk";
import { address, bytes, delegated, list, struct, toHex, u32 } from "./values.ts";

/** Rules that the account's constructor creates. */
export const RULE = { manageAccount: 0, manageDomains: 1, pay: 2 } as const;

export interface Approval {
  account: string;
  rule: number;
  /** Source of the transaction, and one of the rule's signers. */
  signer: string;
  /** Last ledger in which the approval can be used. */
  validUntil: number;
  networkPassphrase: string;
}

/** Fills in the unsigned entries that a simulation returned. */
export function approve(
  entries: xdr.SorobanAuthorizationEntry[],
  { account, rule, signer, validUntil, networkPassphrase }: Approval,
): xdr.SorobanAuthorizationEntry[] {
  return entries.flatMap((entry) => {
    if (ownerOf(entry) !== account) return [entry];
    return [
      accountEntry(entry, rule, [signer], validUntil),
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: accountCheck(entry, rule, validUntil, networkPassphrase),
      }),
    ];
  });
}

/** Whose signature an entry waits for, if it is not the transaction's source. */
export function ownerOf({ credentials }: xdr.SorobanAuthorizationEntry): string | undefined {
  // Version 2 also signs the account's address.
  if (credentials.type !== "sorobanCredentialsAddressV2") return undefined;
  return Address.fromScAddress(credentials.addressV2.address).toString();
}

/** The account's entry, with the rule and everyone who approves under it. */
export function accountEntry(
  { credentials, rootInvocation }: xdr.SorobanAuthorizationEntry,
  rule: number,
  signers: string[],
  validUntil: number,
): xdr.SorobanAuthorizationEntry {
  if (credentials.type !== "sorobanCredentialsAddressV2") throw new Error("Not the account's entry");
  const { address, nonce } = credentials.addressV2;
  // A map needs its keys in the order of the raw keys, not of their text.
  const raw = (signer: string) => toHex(StrKey.decodeEd25519PublicKey(signer));
  const ordered = signers.toSorted((a, b) => (raw(a) < raw(b) ? -1 : 1));
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address,
        nonce,
        signatureExpirationLedger: validUntil,
        signature: struct({
          context_rule_ids: list(u32(rule)),
          signers: xdr.ScVal.scvMap(
            ordered.map(
              (signer) =>
                new xdr.ScMapEntry({ key: delegated(signer), val: bytes(new Uint8Array()) }),
            ),
          ),
        }),
      }),
    ),
    rootInvocation,
  });
}

/** What each signer approves: the account's own check of exactly this call. */
export function accountCheck(
  entry: xdr.SorobanAuthorizationEntry,
  rule: number,
  validUntil: number,
  networkPassphrase: string,
): xdr.SorobanAuthorizedInvocation {
  const account = ownerOf(entry)!;
  const preimage = buildAuthorizationEntryPreimage(entry, validUntil, networkPassphrase);
  const digest = struct({
    account: address(account),
    context_rule_ids: list(u32(rule)),
    signature_payload: bytes(hash(preimage.toXdr())),
  });
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(account).toScAddress(),
        functionName: "__check_auth",
        args: [digest],
      }),
    ),
    subInvocations: [],
  });
}
