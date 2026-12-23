/** A company's account on testnet: its domains, proofs and payments. */
import {
  Address,
  type Asset,
  Networks,
  Operation,
  scValToNative,
  type xdr,
} from "@stellar/stellar-sdk";
import deployment from "../../deployments/testnet.json" with { type: "json" };
import {
  type Call,
  errorCode,
  invoke,
  read,
  type Receipt,
  Refused,
  send,
  sendRefused,
  type Signer,
} from "./network.ts";
import { RULE } from "./smart-account.ts";
import { address, bytes, delegated, fromHex, i128, list, struct, text, u32 } from "./values.ts";

export { deployment };

/** Which root key the registry trusts: our public test key, or the real one. */
export type Root = "demo" | "real";

/** Test dollars and other Stellar assets have seven decimals. */
export const UNIT = 10_000_000n;

/** Payments of a day, in units of 1/10,000,000. */
const DAILY_LIMIT = 500n * UNIT;
const LEDGERS_PER_DAY = 17_280;

/** From `Error` in contracts/payee-policy, and OpenZeppelin's spending limit. */
const REASONS = {
  104: "DomainNotApproved",
  115: "UnknownRecipient",
  116: "NoCurrentAddress",
  117: "AddressChanged",
  118: "TooEarly",
  3221: "SpendingLimitExceeded",
} as const;
export type Reason = (typeof REASONS)[keyof typeof REASONS];

/** One step of a proof, as the prover and the test signer write it. */
export interface SignedStep {
  data: string;
  signature: string;
}

export interface Payee {
  address: string;
  expiresAt: Date;
  payableFrom: Date;
}

export type Payment =
  | { allowed: true; hash: string }
  /** `hash` is missing if the payment was stopped before it was sent. */
  | { allowed: false; reason: Reason; hash?: string };

export interface CompanyInit {
  root: Root;
  account: string;
  token: string;
  admin: Signer;
  clerk: Signer;
}

/** Creates the account. Its rules are fixed by the contract's constructor. */
export async function openAccount(
  root: Root,
  admin: Signer,
  clerk: string,
  asset: Asset,
): Promise<string> {
  const contracts = struct({
    payee_policy: address(deployment.payeePolicies[root]),
    spending_limit: address(deployment.spendingLimit),
    token: address(asset.contractId(Networks.TESTNET)),
  });
  const limit = struct({
    period_ledgers: u32(LEDGERS_PER_DAY),
    spending_limit: i128(DAILY_LIMIT),
  });
  const { result } = await send(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin.address),
      wasmHash: fromHex(deployment.accountWasmHash),
      salt: crypto.getRandomValues(new Uint8Array(32)),
      constructorArgs: [
        list(delegated(admin.address)),
        list(delegated(clerk)),
        contracts,
        limit,
      ],
    }),
  );
  return String(scValToNative(result!));
}

/** Issues an asset's token contract and gives an account some of it. */
export async function issue(issuer: Signer, asset: Asset): Promise<string> {
  await send(issuer, Operation.createStellarAssetContract({ asset }));
  return asset.contractId(Networks.TESTNET);
}

export async function mint(issuer: Signer, token: string, to: string, amount: bigint) {
  await invoke(issuer, { contract: token, method: "mint", args: [address(to), i128(amount)] });
}

export async function transfer(from: Signer, token: string, to: string, amount: bigint) {
  const args = [address(from.address), address(to), i128(amount)];
  await invoke(from, { contract: token, method: "transfer", args });
}

/** Has the registry check a chain and store the address. Anyone may do this. */
export function prove(root: Root, sender: Signer, steps: SignedStep[]): Promise<Receipt> {
  const chain = steps.map(({ data, signature }) =>
    struct({ data: bytes(fromHex(data)), signature: bytes(fromHex(signature)) }),
  );
  return invoke(sender, {
    contract: deployment.registries[root],
    method: "prove",
    args: [list(...chain)],
  });
}

export class Company {
  readonly root: Root;
  readonly account: string;
  readonly token: string;
  readonly #policy: string;
  readonly #admin: Signer;
  readonly #clerk: Signer;
  /**
   * Lets later refusals be put on the ledger. See `sendRefused`. Only between
   * G-accounts: a contract keeps its tokens in another kind of ledger entry.
   */
  #lastAllowed: { resources: xdr.SorobanTransactionData; recipient: string } | undefined;

  constructor({ root, account, token, admin, clerk }: CompanyInit) {
    this.root = root;
    this.account = account;
    this.token = token;
    this.#policy = deployment.payeePolicies[root];
    this.#admin = admin;
    this.#clerk = clerk;
  }

  approve(domain: string): Promise<Receipt> {
    return invoke(this.#admin, this.#policyCall("approve_domain", domain), {
      account: this.account,
      rule: RULE.manageDomains,
    });
  }

  /** Tells the account which domain a proven address belongs to. Anyone may. */
  link(sender: Signer, domain: string): Promise<Receipt> {
    return invoke(sender, this.#policyCall("link", domain));
  }

  /** Whom a domain stands for now, or why it cannot be paid. */
  async payee(domain: string): Promise<Payee | Reason> {
    let payee;
    try {
      // Only a preview of `link`, which unlike `payee` says what is missing.
      payee = scValToNative((await read(this.#policyCall("link", domain)))!);
    } catch (error) {
      const reason = error instanceof Refused ? this.#reason(error.events) : undefined;
      if (reason === undefined) throw error;
      return reason;
    }
    const date = (seconds: bigint) => new Date(Number(seconds) * 1000);
    return {
      address: payee.address,
      expiresAt: date(payee.expires_at),
      payableFrom: date(payee.payable_from),
    };
  }

  async balance(): Promise<bigint> {
    const call = { contract: this.token, method: "balance", args: [address(this.account)] };
    return scValToNative((await read(call))!);
  }

  /**
   * The clerk sends tokens to an address. The account itself decides whether
   * they may go there. Nothing here checks first.
   */
  async pay(to: string, amount: bigint): Promise<Payment> {
    const acting = { account: this.account, rule: RULE.pay };
    const call = {
      contract: this.token,
      method: "transfer",
      args: [address(this.account), address(to), i128(amount)],
    };
    try {
      const { hash, resources } = await invoke(this.#clerk, call, acting);
      if (isAccount(to)) this.#lastAllowed = { resources, recipient: to };
      return { allowed: true, hash };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const reason = this.#reason(error.events);
      if (reason === undefined) throw error;
      if (this.#lastAllowed === undefined || !isAccount(to)) return { allowed: false, reason };
      const { hash, events } = await sendRefused(this.#clerk, call, acting, this.#lastAllowed, to);
      // The ledger has the last word on why.
      const onLedger = this.#reason(events);
      if (onLedger === undefined) throw new Error(`${hash} failed for another reason`);
      return { allowed: false, reason: onLedger, hash };
    }
  }

  #reason(events: xdr.DiagnosticEvent[]): Reason | undefined {
    const code =
      errorCode(events, this.#policy) ?? errorCode(events, deployment.spendingLimit) ?? 0;
    return REASONS[code as keyof typeof REASONS];
  }

  #policyCall(method: string, domain: string): Call {
    const args = [address(this.account), text(domain)];
    return { contract: this.#policy, method, args };
  }
}

const isAccount = (address: string) => address.startsWith("G");
