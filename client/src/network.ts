/** Sending transactions to testnet. */
import {
  Account,
  Address,
  hash,
  Keypair,
  Networks,
  Operation,
  rpc,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { approve } from "./smart-account.ts";
import { toHex } from "./values.ts";

export const NETWORK = Networks.TESTNET;
export const server = new rpc.Server("https://soroban-testnet.stellar.org");

/** About five minutes. */
const APPROVAL_LEDGERS = 60;
const TIMEOUT_SECONDS = 60;
/** For clocks that differ a little, and for the last ledger to close. */
const LEDGER_MARGIN_MS = 15_000;
/**
 * The most to pay for a place in a ledger: 0.2 test XLM, in stroops. The
 * network charges only what it takes to get in, but at the minimum bid a
 * transaction can expire unseen when testnet is busy.
 */
const FEE_BID = "2000000";

/**
 * Room for a recipient that takes more space on the ledger than the last one,
 * with more signers for example, and what that room costs in stroops.
 */
const RECIPIENT_BYTES = 8_192;
const RECIPIENT_FEE = 200_000n;

export interface Call {
  contract: string;
  method: string;
  args: xdr.ScVal[];
}

/** The smart account to act for, and which of its rules applies. */
export interface ActingFor {
  account: string;
  rule: number;
}

/** A key in memory or a wallet in the browser. */
export interface Signer {
  address: string;
  sign(tx: Transaction): Promise<Transaction>;
  /**
   * Signs an authorization for a transaction that somebody else sends. Takes
   * the text to hash and sign, as base64 XDR.
   */
  signEntry(preimage: string): Promise<Uint8Array>;
}

export function keySigner(key: Keypair): Signer {
  return {
    address: key.publicKey(),
    async sign(tx) {
      tx.sign(key);
      return tx;
    },
    async signEntry(preimage) {
      return key.sign(hash(xdr.HashIdPreimage.fromXdr(preimage, "base64").toXdr()));
    },
  };
}

export interface Receipt {
  hash: string;
  result: xdr.ScVal | undefined;
  /** The ledger entries and limits the transaction declared. */
  resources: xdr.SorobanTransactionData;
}

/** The network's preview says that the call would fail. */
export class Refused extends Error {
  readonly events: xdr.DiagnosticEvent[];

  constructor({ error, events }: rpc.Api.SimulateTransactionErrorResponse) {
    const log = events.map(({ event }) => {
      const { topics, data } = event.body.v0;
      return JSON.stringify([...topics, data].map((value) => value.toJson()));
    });
    super([error, ...log].join("\n"));
    this.events = events;
  }
}

/** The error code with which a contract stopped a call, if it did. */
export function errorCode(events: xdr.DiagnosticEvent[], contract: string): number | undefined {
  for (const { event } of events) {
    const [name, value] = event.body.v0.topics;
    if (
      event.contractId !== null &&
      Address.contract(event.contractId.toXdr()).toString() === contract &&
      name?.type === "scvSymbol" &&
      name.sym.toString() === "error" &&
      value?.type === "scvError" &&
      value.error.type === "sceContract"
    ) {
      return value.error.contractCode;
    }
  }
  return undefined;
}

/**
 * Makes sure that an account exists and has test XLM. The faucet's own
 * transactions can expire when testnet is busy, so it is asked again.
 */
export async function fund(address: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return void (await server.fundAddress(address));
    } catch (error) {
      const exists = await server.getAccount(address).then(
        () => true,
        () => false,
      );
      if (exists) return;
      if (attempt === 3) throw error;
    }
  }
}

/**
 * Whether the node reports trouble of its own, such as "preflight queue full;
 * retry later". JSON-RPC reserves these codes for that. The SDK throws the
 * node's error as it is, which is not an `Error`.
 */
function isBusy(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  const code = Number(error.code);
  return code === -32603 || (code >= -32099 && code <= -32000);
}

/**
 * Asks a question again if no answer came. The public node drops requests when
 * it is busy. Only for questions: a second transaction could pay twice.
 */
export async function patient<T>(question: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await question();
    } catch (error) {
      const busy = isBusy(error);
      // The node's own answers, such as "not found", are not of this type.
      const unanswered = error instanceof Error && !error.message.startsWith("Account not found");
      if (busy && attempt === 6) {
        throw new Error("Stellar's public node is busy. Try again in a minute.");
      }
      if (!busy && (!unanswered || attempt === 3)) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

/**
 * The SDK calls every failed look-up a missing account, even without a
 * connection. A second question that always has an answer tells them apart.
 */
export async function accountOf(address: string) {
  try {
    return await server.getAccount(address);
  } catch (error) {
    await latestLedger();
    throw error;
  }
}

/** Creates new accounts, paid by the first, so that the faucet is used once. */
export async function fundAll(first: Keypair, ...others: Keypair[]): Promise<void> {
  await fund(first.publicKey());
  await sendClassic(
    others.map((key) =>
      Operation.createAccount({ destination: key.publicKey(), startingBalance: "500" }),
    ),
    [first],
  );
}

/** Sends classic operations, which need no preview. The first key pays. */
export async function sendClassic(
  operations: xdr.Operation[],
  keys: [Keypair, ...Keypair[]],
): Promise<void> {
  const tx = (await builder(keys[0].publicKey(), operations)).build();
  tx.sign(...keys);
  succeeded(await finish(tx));
}

/** Sends one classic operation, such as a trustline, from a person's wallet. */
export async function sendOwn(source: Signer, operation: xdr.Operation): Promise<string> {
  const tx = (await builder(source.address, [operation])).build();
  return succeeded(await finish(await source.sign(tx))).txHash;
}

/** Previews a contract call, approves it, and sends it. */
export async function send(
  source: Signer,
  operation: xdr.Operation,
  acting?: ActingFor,
): Promise<Receipt> {
  const { approved, preview } = await previewAs(await accountOf(source.address), operation, acting);
  return sendPreviewed(source, approved, preview);
}

/** Has the network run a call without sending it. Needs nobody's signature. */
async function previewAs(source: Account, operation: xdr.Operation, acting?: ActingFor) {
  const preview = await simulate(source, operation);
  if (acting === undefined) return { approved: operation, preview };
  const approved = approveAs(source.accountId(), operation, preview, acting);
  // The first preview skips the account's own checks. This one runs them.
  return { approved, preview: await simulate(source, approved) };
}

async function sendPreviewed(
  source: Signer,
  operation: xdr.Operation,
  preview: rpc.Api.SimulateTransactionSuccessResponse,
): Promise<Receipt> {
  const tx = (await builder(source.address, [operation])).build();
  const ready = rpc.assembleTransaction(tx, preview).build();
  const { txHash, returnValue } = succeeded(await finish(await source.sign(ready)));
  return { hash: txHash, result: returnValue, resources: preview.transactionData.build() };
}

/** Sends a call whose authorizations have been signed already. */
export async function sendApproved(
  source: Signer,
  operation: xdr.Operation,
  auth: xdr.SorobanAuthorizationEntry[],
): Promise<Receipt> {
  const approved = withAuth(operation, auth);
  return sendPreviewed(source, approved, await simulate(await accountOf(source.address), approved));
}

/** Which authorizations a call would need, and as of which ledger. */
export async function previewAuth(source: string, call: Call) {
  const { result, latestLedger } = await simulate(await accountOf(source), operationFor(call));
  return { auth: result?.auth ?? [], ledger: latestLedger };
}

export const latestLedger = async () =>
  (await patient(() => server.getLatestLedger())).sequence;

export const invoke = (source: Signer, call: Call, acting?: ActingFor) =>
  send(source, operationFor(call), acting);

/** What a call by `source` would do. Throws `Refused` if it would fail. */
export const tryOut = (source: string, call: Call, acting: ActingFor) =>
  previewAs(unfunded(source), operationFor(call), acting);

/** Asks a contract without sending anything. */
export async function read(call: Call): Promise<xdr.ScVal | undefined> {
  const nobody = unfunded(Keypair.random().publicKey());
  return (await simulate(nobody, operationFor(call))).result?.retval;
}

/**
 * Sends a payment that will be refused, so that the refusal is on the public
 * ledger. A failed preview does not list the ledger entries the transaction
 * needs, so they are taken from an earlier, allowed payment and adjusted to
 * the new recipient.
 */
export async function sendRefused(
  source: Signer,
  call: Call,
  acting: ActingFor,
  allowed: { resources: xdr.SorobanTransactionData; recipient: string },
  recipient: string,
): Promise<{ hash: string; events: xdr.DiagnosticEvent[] }> {
  const operation = operationFor(call);
  const preview = await simulate(await accountOf(source.address), operation);
  const approved = approveAs(source.address, operation, preview, acting);
  const keys = (entry: xdr.LedgerKey[]) =>
    entry.map((key) => replaceAccount(key, allowed.recipient, recipient));
  const old = new SorobanDataBuilder(allowed.resources);
  const nonces = new SorobanDataBuilder(preview.transactionData.build())
    .getReadWrite()
    .filter(isNonce);
  const { instructions, diskReadBytes, writeBytes } = allowed.resources.resources;
  const resources = old
    .setResources(instructions, diskReadBytes + RECIPIENT_BYTES, writeBytes + RECIPIENT_BYTES)
    .setResourceFee((allowed.resources.resourceFee + RECIPIENT_FEE).toString())
    .setFootprint(keys(old.getReadOnly()), [
      ...keys(old.getReadWrite()).filter((key) => !isNonce(key)),
      ...nonces,
    ])
    .build();
  const fee = BigInt(FEE_BID) + resources.resourceFee;
  const tx = await builder(source.address, [approved], fee.toString());
  const done = await finish(await source.sign(tx.setSorobanData(resources).build()));
  if (done.status !== rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Transaction ${done.txHash} was not refused: ${done.status}`);
  }
  return { hash: done.txHash, events: done.diagnosticEventsXdr ?? [] };
}

const operationFor = ({ contract, method, args }: Call) =>
  Operation.invokeContractFunction({ contract, function: method, args });

function builderFor(account: Account, operations: xdr.Operation[], fee = FEE_BID) {
  const tx = new TransactionBuilder(account, { fee, networkPassphrase: NETWORK });
  for (const operation of operations) tx.addOperation(operation);
  return tx.setTimeout(TIMEOUT_SECONDS);
}

const builder = async (source: string, operations: xdr.Operation[], fee?: string) =>
  builderFor(await accountOf(source), operations, fee);

/** A preview needs a source account, but not one that exists. */
const unfunded = (address: string) => new Account(address, "0");

async function simulate(source: Account, operation: xdr.Operation) {
  const tx = builderFor(source, [operation]).build();
  return checked(await patient(() => server.simulateTransaction(tx)));
}

function checked(preview: rpc.Api.SimulateTransactionResponse) {
  if (rpc.Api.isSimulationError(preview)) throw new Refused(preview);
  return preview;
}

/** The same operation, approved in the name of a smart account. */
function approveAs(
  signer: string,
  operation: xdr.Operation,
  preview: rpc.Api.SimulateTransactionSuccessResponse,
  acting: ActingFor,
) {
  const auth = approve(preview.result?.auth ?? [], {
    ...acting,
    signer,
    validUntil: preview.latestLedger + APPROVAL_LEDGERS,
    networkPassphrase: NETWORK,
  });
  return withAuth(operation, auth);
}

function withAuth({ body }: xdr.Operation, auth: xdr.SorobanAuthorizationEntry[]) {
  if (body.type !== "invokeHostFunction") throw new Error("Not a contract call");
  return Operation.invokeHostFunction({ func: body.invokeHostFunctionOp.hostFunction, auth });
}

function succeeded(done: rpc.Api.GetTransactionResponse) {
  if (done.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new Error("The network did not take this in time, so nothing happened. Try again.");
  }
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${done.txHash}: ${done.status}`);
  }
  return done;
}

/** The network answered, and it will not take the transaction. */
class NotAccepted extends Error {}

/**
 * Sends a transaction and waits until it is on the ledger, failed or not. A
 * request that gets no answer does not end the wait: the transaction may have
 * arrived, and a person who is told to try again could pay twice.
 */
async function finish(tx: Transaction): Promise<rpc.Api.GetTransactionResponse> {
  const hash = toHex(tx.hash());
  // After this the network can no longer take it, so "not found" is final.
  const end = Number(tx.timeBounds!.maxTime) * 1000 + LEDGER_MARGIN_MS;
  let sent = false;
  let unanswered = false;
  for (;;) {
    const late = Date.now() > end;
    try {
      if (!sent && !late) {
        const { status, errorResult } = await server.sendTransaction(tx);
        // If an earlier try did arrive, the network refuses the second one.
        if (status === "ERROR" && !unanswered) {
          throw new NotAccepted(`Not accepted: ${JSON.stringify(errorResult?.toJson())}`);
        }
        // A full queue took nothing. The same transaction never counts twice.
        sent = status !== "TRY_AGAIN_LATER";
      }
      const found = await server.getTransaction(hash);
      if (found.status !== rpc.Api.GetTransactionStatus.NOT_FOUND || late) return found;
    } catch (error) {
      if (error instanceof NotAccepted) throw error;
      if (late) {
        throw new Error(
          `The network stopped answering, so this may have gone through. Look up transaction ${hash} before you try again.`,
        );
      }
      unanswered = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** Replaces one account by another wherever a ledger key names it. */
function replaceAccount(key: xdr.LedgerKey, from: string, to: string): xdr.LedgerKey {
  const raw = (account: string) => toHex(Keypair.fromPublicKey(account).rawPublicKey());
  return xdr.LedgerKey.fromXdr(toHex(key.toXdr()).replaceAll(raw(from), raw(to)), "hex");
}

const isNonce = (key: xdr.LedgerKey) =>
  key.type === "contractData" && key.contractData.key.type === "scvLedgerKeyNonce";
