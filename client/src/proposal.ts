/**
 * Admin actions of a company with several admins, who all have to sign.
 *
 * The first admin creates a proposal and signs it. It travels to the next one
 * as text, in a link. The last admin signs the transaction and sends it. The
 * text holds the exact call that the account will check, so nobody on the way
 * can change it without breaking the signatures.
 */
import {
  Address,
  authorizeEntry,
  Operation,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  type Call,
  latestLedger,
  NETWORK,
  previewAuth,
  type Receipt,
  sendApproved,
  type Signer,
} from "./network.ts";
import { accountCheck, accountEntry, ownerOf } from "./smart-account.ts";

/** About a day for everyone to sign. After that the account refuses it. */
const VALID_LEDGERS = 17_280;

export interface Proposal {
  account: string;
  rule: number;
  call: Call;
  /** Who has signed so far. */
  signed: string[];
  /** Last ledger in which it can be sent. */
  validUntil: number;
  /** All of the above and the signatures, to pass on to the next admin. */
  text: string;
}

/** What `text` holds, as base64 XDR where the network has its own format. */
interface Content {
  /** The account's entry, which names the call. */
  entry: string;
  rule: number;
  validUntil: number;
  /** One signed entry for each admin so far. */
  signatures: string[];
}

/** Creates a proposal with the first signature on it. */
export async function propose(
  signer: Signer,
  call: Call,
  account: string,
  rule: number,
): Promise<Proposal> {
  const { auth, ledger } = await previewAuth(signer.address, call);
  const entry = auth.find((entry) => ownerOf(entry) === account);
  if (entry === undefined) throw new Error("This call does not need the account's approval");
  const validUntil = ledger + VALID_LEDGERS;
  return cosign(signer, read({ entry: entry.toXdr("base64"), rule, validUntil, signatures: [] }));
}

/** Adds a signature. Sends nothing. */
export async function cosign(signer: Signer, proposal: Proposal): Promise<Proposal> {
  const { entry, rule, validUntil, signatures } = contentOf(proposal.text);
  const unsigned = new xdr.SorobanAuthorizationEntry({
    // Wallets do not all know version 2 yet. The account's own entry uses it.
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(signer.address).toScAddress(),
        nonce: crypto.getRandomValues(new BigInt64Array(1))[0]!,
        signatureExpirationLedger: validUntil,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: accountCheck(parse(entry), rule, validUntil, NETWORK),
  });
  const signed = await authorizeEntry(
    unsigned,
    (preimage) => signer.signEntry(preimage.toXdr("base64")),
    validUntil,
    NETWORK,
  );
  return read({ entry, rule, validUntil, signatures: [...signatures, signed.toXdr("base64")] });
}

/** The last admin signs the transaction itself, and sends it. */
export async function complete(signer: Signer, proposal: Proposal): Promise<Receipt> {
  const { entry, rule, validUntil, signatures } = contentOf(proposal.text);
  const { contract, method, args } = proposal.call;
  const everyone = [...proposal.signed, signer.address];
  return sendApproved(signer, Operation.invokeContractFunction({ contract, function: method, args }), [
    accountEntry(parse(entry), rule, everyone, validUntil),
    ...signatures.map(parse),
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: accountCheck(parse(entry), rule, validUntil, NETWORK),
    }),
  ]);
}

/** Reads a proposal from a link. Throws if it is not one. */
export const readProposal = (text: string): Proposal => read(contentOf(text));

/** Whether there is still time to send it. */
export const isOpen = async ({ validUntil }: Proposal) => (await latestLedger()) < validUntil;

function read(content: Content): Proposal {
  const entry = parse(content.entry);
  const { function: called, subInvocations } = entry.rootInvocation;
  const account = ownerOf(entry);
  if (
    account === undefined ||
    called.type !== "sorobanAuthorizedFunctionTypeContractFn" ||
    subInvocations.length > 0
  ) {
    throw new Error("This link is not complete. Copy it again from the admin who sent it.");
  }
  const { contractAddress, functionName, args } = called.contractFn;
  return {
    account,
    rule: content.rule,
    call: {
      contract: Address.fromScAddress(contractAddress).toString(),
      method: functionName.toString(),
      args,
    },
    signed: content.signatures.map((signature) => signerOf(parse(signature))),
    validUntil: content.validUntil,
    text: btoa(JSON.stringify(content)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
  };
}

function contentOf(text: string): Content {
  let content: Partial<Content>;
  try {
    content = JSON.parse(atob(text.replaceAll("-", "+").replaceAll("_", "/")));
  } catch {
    throw new Error("This link is not complete. Copy it again from the admin who sent it.");
  }
  const { entry, rule, validUntil, signatures } = content;
  if (
    typeof entry !== "string" ||
    typeof rule !== "number" ||
    typeof validUntil !== "number" ||
    !Array.isArray(signatures)
  ) {
    throw new Error("This link is not complete. Copy it again from the admin who sent it.");
  }
  return { entry, rule, validUntil, signatures };
}

function signerOf({ credentials }: xdr.SorobanAuthorizationEntry): string {
  if (credentials.type !== "sorobanCredentialsAddress") throw new Error("This is not a signature.");
  return Address.fromScAddress(credentials.address.address).toString();
}

const parse = (text: string) => xdr.SorobanAuthorizationEntry.fromXdr(text, "base64");

/** The arguments of a call as plain values. */
export const argsOf = ({ args }: Call): unknown[] => args.map((arg) => scValToNative(arg));
