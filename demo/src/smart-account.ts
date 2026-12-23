/**
 * Approves a call in the name of a company's smart account.
 *
 * The person signs only the transaction itself, so any Stellar wallet works.
 * Two authorization entries connect that signature to the account:
 *   1. The account's own entry says which rule applies and who approves.
 *      It holds no signature.
 *   2. An entry for the person covers the account's check of exactly this
 *      call. It is valid because the person's key signs the transaction.
 */
import { Address, buildAuthorizationEntryPreimage, hash, xdr } from "@stellar/stellar-sdk";
import { address, bytes, delegated, list, single, struct, u32 } from "./values.ts";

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
  approval: Approval,
): xdr.SorobanAuthorizationEntry[] {
  return entries.flatMap((entry) => {
    const { credentials } = entry;
    // Version 2 also signs the account's address.
    if (credentials.type !== "sorobanCredentialsAddressV2") return [entry];
    const owner = Address.fromScAddress(credentials.addressV2.address).toString();
    if (owner !== approval.account) return [entry];
    return approveEntry(entry, credentials.addressV2, approval);
  });
}

function approveEntry(
  entry: xdr.SorobanAuthorizationEntry,
  credentials: xdr.SorobanAddressCredentials,
  { account, rule, signer, validUntil, networkPassphrase }: Approval,
): xdr.SorobanAuthorizationEntry[] {
  const ruleIds = list(u32(rule));
  const preimage = buildAuthorizationEntryPreimage(entry, validUntil, networkPassphrase);
  const digest = struct({
    account: address(account),
    context_rule_ids: ruleIds,
    signature_payload: bytes(hash(preimage.toXdr())),
  });
  return [
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
        new xdr.SorobanAddressCredentials({
          address: credentials.address,
          nonce: credentials.nonce,
          signatureExpirationLedger: validUntil,
          signature: struct({
            context_rule_ids: ruleIds,
            signers: single(delegated(signer), bytes(new Uint8Array())),
          }),
        }),
      ),
      rootInvocation: entry.rootInvocation,
    }),
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: Address.fromString(account).toScAddress(),
            functionName: "__check_auth",
            args: [digest],
          }),
        ),
        subInvocations: [],
      }),
    }),
  ];
}
