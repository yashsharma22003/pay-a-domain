/** Sending transactions to testnet. */
import {
  Address, BASE_FEE, Keypair, Networks, Operation, rpc, SorobanDataBuilder, TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { approve } from "./smart-account.ts";

export const NETWORK = Networks.TESTNET;
const server = new rpc.Server("https://soroban-testnet.stellar.org");

/** About five minutes. */
const APPROVAL_LEDGERS = 60;
const TIMEOUT_SECONDS = 60;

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

export interface Receipt {
  hash: string;
  result: xdr.ScVal | undefined;
  /** The ledger entries and limits the transaction declared. */
  resources: xdr.SorobanTransactionData;
}

/** The network's preview says that the call would fail. */
class Refused extends Error {
  constructor({ error, events }: rpc.Api.SimulateTransactionErrorResponse) {
    const log = events.map(({ event }) => {
      const { topics, data } = event.body.v0;
      return JSON.stringify([...topics, data].map((value) => value.toJson()));
    });
    super([error, ...log].join("\n"));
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

/** Creates an account with test XLM. */
export async function newWallet(): Promise<Keypair> {
  const wallet = Keypair.random();
  await server.fundAddress(wallet.publicKey());
  return wallet;
}

/** Sends classic operations, which need no preview. */
export async function sendClassic(operations: xdr.Operation[], signers: Keypair[]) {
  const [source] = signers;
  if (source === undefined) throw new Error("No signer");
  const tx = (await builder(source, operations)).build();
  tx.sign(...signers);
  await submit(tx);
}

/** Previews a contract call, approves it, and sends it. */
export async function send(
  source: Keypair,
  operation: xdr.Operation,
  acting?: ActingFor,
): Promise<Receipt> {
  const preview = await simulate(source, operation);
  let approved = operation;
  let final = preview;
  if (acting !== undefined) {
    approved = await approveAs(source, operation, preview, acting);
    // The first preview skips the account's own checks. This one runs them.
    final = await simulate(source, approved);
  }
  const tx = rpc.assembleTransaction(await transaction(source, approved), final).build();
  tx.sign(source);
  const { txHash, returnValue } = await submit(tx);
  return { hash: txHash, result: returnValue, resources: final.transactionData.build() };
}

export const invoke = (source: Keypair, call: Call, acting?: ActingFor) =>
  send(source, operationFor(call), acting);

/**
 * Sends a payment that will be refused, so that the refusal is on the public
 * ledger. A failed preview does not list the ledger entries
 * the transaction needs, so they are taken from an earlier, allowed payment
 * and adjusted to the new recipient.
 */
export async function sendRefused(
  source: Keypair,
  call: Call,
  acting: ActingFor,
  allowed: { resources: xdr.SorobanTransactionData; recipient: string },
  recipient: string,
): Promise<{ hash: string; events: xdr.DiagnosticEvent[] }> {
  const operation = operationFor(call);
  const preview = await simulate(source, operation);
  const approved = await approveAs(source, operation, preview, acting);
  const keys = (entry: xdr.LedgerKey[]) =>
    entry.map((key) => replaceAccount(key, allowed.recipient, recipient));
  const old = new SorobanDataBuilder(allowed.resources);
  const nonces = new SorobanDataBuilder(preview.transactionData.build())
    .getReadWrite()
    .filter(isNonce);
  const resources = old
    .setFootprint(
      keys(old.getReadOnly()),
      [...keys(old.getReadWrite()).filter((key) => !isNonce(key)), ...nonces],
    )
    .build();
  const fee = BigInt(BASE_FEE) + resources.resourceFee;
  const tx = (await builder(source, [approved], fee.toString())).setSorobanData(resources).build();
  tx.sign(source);
  const done = await finish(tx);
  if (done.status !== rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`Transaction ${done.txHash} was not refused: ${done.status}`);
  }
  return { hash: done.txHash, events: done.diagnosticEventsXdr ?? [] };
}

const operationFor = ({ contract, method, args }: Call) =>
  Operation.invokeContractFunction({ contract, function: method, args });

async function builder(source: Keypair, operations: xdr.Operation[], fee = BASE_FEE) {
  const account = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(account, { fee, networkPassphrase: NETWORK });
  for (const operation of operations) tx.addOperation(operation);
  return tx.setTimeout(TIMEOUT_SECONDS);
}

const transaction = async (source: Keypair, operation: xdr.Operation) =>
  (await builder(source, [operation])).build();

async function simulate(source: Keypair, operation: xdr.Operation) {
  const preview = await server.simulateTransaction(await transaction(source, operation));
  if (rpc.Api.isSimulationError(preview)) throw new Refused(preview);
  return preview;
}

/** The same operation, approved in the name of a smart account. */
async function approveAs(
  source: Keypair,
  operation: xdr.Operation,
  preview: rpc.Api.SimulateTransactionSuccessResponse,
  acting: ActingFor,
) {
  const { body } = operation;
  if (body.type !== "invokeHostFunction") throw new Error("Not a contract call");
  return Operation.invokeHostFunction({
    func: body.invokeHostFunctionOp.hostFunction,
    auth: approve(preview.result?.auth ?? [], {
      ...acting,
      signer: source.publicKey(),
      validUntil: preview.latestLedger + APPROVAL_LEDGERS,
      networkPassphrase: NETWORK,
    }),
  });
}

type SignedTransaction = ReturnType<TransactionBuilder["build"]>;

async function submit(tx: SignedTransaction) {
  const done = await finish(tx);
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${done.txHash}: ${done.status}`);
  }
  return done;
}

/** Sends a transaction and waits until it is on the ledger, failed or not. */
async function finish(tx: SignedTransaction) {
  const { hash, status, errorResult } = await server.sendTransaction(tx);
  if (status !== "PENDING") {
    throw new Error(`Not accepted: ${status} ${JSON.stringify(errorResult?.toJson())}`);
  }
  return server.pollTransaction(hash, { attempts: TIMEOUT_SECONDS });
}

/** Replaces one account by another wherever a ledger key names it. */
function replaceAccount(key: xdr.LedgerKey, from: string, to: string): xdr.LedgerKey {
  const raw = (account: string) => Buffer.from(Keypair.fromPublicKey(account).rawPublicKey());
  const hex = Buffer.from(key.toXdr()).toString("hex");
  return xdr.LedgerKey.fromXdr(
    hex.replaceAll(raw(from).toString("hex"), raw(to).toString("hex")),
    "hex",
  );
}

const isNonce = (key: xdr.LedgerKey) =>
  key.type === "contractData" && key.contractData.key.type === "scvLedgerKeyNonce";
