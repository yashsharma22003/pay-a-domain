/** A company's account on testnet: its domains, proofs and payments. */
import {
  Address,
  Asset,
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

/** The dollar that Circle issues on testnet. https://faucet.circle.com gives some away. */
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");

/** At about five seconds each. */
export const LEDGERS_PER_DAY = 17_280;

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

/** Why a contract can refuse the records of an honest domain. From crates/dnssec. */
const PROOF_ERRORS = {
  20: "UnsupportedRsaKey",
  33: "UnsupportedAlgorithm",
  50: "TimeOutOfRange",
  51: "NotYetValid",
  52: "Expired",
  53: "OlderThanCurrent",
  54: "ConflictsWithCurrent",
  60: "InvalidPayment",
  61: "UnknownField",
  62: "UnknownNetwork",
  63: "InvalidAddress",
  64: "DuplicatePayment",
  65: "NoPayment",
} as const;
export type ProofError = (typeof PROOF_ERRORS)[keyof typeof PROOF_ERRORS];

/** One step of a proof, as the prover and the test signer write it. */
export interface SignedStep {
  data: string;
  signature: string;
}

/** What the registry holds for a domain. */
export interface Binding {
  address: string;
  expiresAt: Date;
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
  /** Who acts for the company here. A person has one role, or none. */
  admin?: Signer | undefined;
  clerk?: Signer | undefined;
}

export interface Opening {
  clerks: string[];
  asset: Asset;
  /** The most the clerks can pay in a day, in units of 1/10,000,000. */
  dailyLimit: bigint;
}

/** Creates the account. Its rules are fixed by the contract's constructor. */
export async function openAccount(
  root: Root,
  admin: Signer,
  { clerks, asset, dailyLimit }: Opening,
): Promise<string> {
  const contracts = struct({
    payee_policy: address(deployment.payeePolicies[root]),
    spending_limit: address(deployment.spendingLimit),
    token: address(asset.contractId(Networks.TESTNET)),
  });
  const limit = struct({
    period_ledgers: u32(LEDGERS_PER_DAY),
    spending_limit: i128(dailyLimit),
  });
  const { result } = await send(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin.address),
      wasmHash: fromHex(deployment.accountWasmHash),
      salt: crypto.getRandomValues(new Uint8Array(32)),
      constructorArgs: [
        list(delegated(admin.address)),
        list(...clerks.map(delegated)),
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
export const prove = (root: Root, sender: Signer, steps: SignedStep[]): Promise<Receipt> =>
  invoke(sender, chainCall(deployment.registries[root], "prove", steps));

/** What the registry would say to a chain. Sends nothing and costs nothing. */
export const previewProof = (root: Root, steps: SignedStep[]): Promise<ProofError | undefined> =>
  previewChain(chainCall(deployment.registries[root], "prove", steps));

/**
 * Has a contract on testnet check the first five steps of a real domain's
 * chain, up to its own keys. Needs no payment record, and sends nothing.
 */
export const previewKeys = (steps: SignedStep[]): Promise<ProofError | undefined> =>
  previewChain(chainCall(deployment.probe, "check", steps));

/** The address the registry holds for a domain, if it may be used now. */
export async function resolve(root: Root, domain: string): Promise<Binding | undefined> {
  const call = { contract: deployment.registries[root], method: "resolve", args: [text(domain)] };
  const binding = scValToNative((await read(call))!);
  return binding ? { address: binding.address, expiresAt: date(binding.expires_at) } : undefined;
}

/** Tells an account which domain a proven address belongs to. Anyone may. */
export const link = (root: Root, sender: Signer, account: string, domain: string) =>
  invoke(sender, policyCall(root, "link", account, domain));

/**
 * Whom a domain stands for in an account now, or why it cannot be paid. Only a
 * preview of `link`, which unlike the contract's `payee` says what is missing.
 */
export async function payee(root: Root, account: string, domain: string): Promise<Payee | Reason> {
  let found;
  try {
    found = scValToNative((await read(policyCall(root, "link", account, domain)))!);
  } catch (error) {
    const code =
      error instanceof Refused ? errorCode(error.events, deployment.payeePolicies[root]) : undefined;
    const reason = REASONS[code as keyof typeof REASONS];
    if (reason === undefined) throw error;
    return reason;
  }
  return {
    address: found.address,
    expiresAt: date(found.expires_at),
    payableFrom: date(found.payable_from),
  };
}

const chainCall = (contract: string, method: string, steps: SignedStep[]): Call => ({
  contract,
  method,
  args: [
    list(
      ...steps.map(({ data, signature }) =>
        struct({ data: bytes(fromHex(data)), signature: bytes(fromHex(signature)) }),
      ),
    ),
  ],
});

async function previewChain(call: Call): Promise<ProofError | undefined> {
  try {
    await read(call);
    return undefined;
  } catch (error) {
    const reason = proofError(error, call.contract);
    if (reason === undefined) throw error;
    return reason;
  }
}

function proofError(error: unknown, contract: string): ProofError | undefined {
  if (!(error instanceof Refused)) return undefined;
  return PROOF_ERRORS[errorCode(error.events, contract) as keyof typeof PROOF_ERRORS];
}

const policyCall = (root: Root, method: string, account: string, domain: string): Call => ({
  contract: deployment.payeePolicies[root],
  method,
  args: [address(account), text(domain)],
});

const date = (seconds: bigint) => new Date(Number(seconds) * 1000);

export class Company {
  readonly root: Root;
  readonly account: string;
  readonly token: string;
  readonly #policy: string;
  readonly #admin: Signer | undefined;
  readonly #clerk: Signer | undefined;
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
    return this.#manage("approve_domain", domain);
  }

  /** Stops all payments to a domain at once, until it is approved again. */
  remove(domain: string): Promise<Receipt> {
    return this.#manage("remove_domain", domain);
  }

  /** Lets one more person pay. The limit is for all clerks together. */
  addClerk(clerk: string): Promise<Receipt> {
    return this.#manageAccount("add_signer", u32(RULE.pay), delegated(clerk));
  }

  /** Takes effect at once. The account needs at least one clerk. */
  removeClerk(signerId: number): Promise<Receipt> {
    return this.#manageAccount("remove_signer", u32(RULE.pay), u32(signerId));
  }

  link(sender: Signer, domain: string): Promise<Receipt> {
    return link(this.root, sender, this.account, domain);
  }

  payee(domain: string): Promise<Payee | Reason> {
    return payee(this.root, this.account, domain);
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
    const clerk = present(this.#clerk, "clerk");
    const acting = { account: this.account, rule: RULE.pay };
    const call = {
      contract: this.token,
      method: "transfer",
      args: [address(this.account), address(to), i128(amount)],
    };
    try {
      const { hash, resources } = await invoke(clerk, call, acting);
      if (isAccount(to)) this.#lastAllowed = { resources, recipient: to };
      return { allowed: true, hash };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const reason = this.#reason(error.events);
      if (reason === undefined) throw error;
      if (this.#lastAllowed === undefined || !isAccount(to)) return { allowed: false, reason };
      const { hash, events } = await sendRefused(clerk, call, acting, this.#lastAllowed, to);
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

  #manage(method: string, domain: string): Promise<Receipt> {
    const call = policyCall(this.root, method, this.account, domain);
    return this.#asAdmin(call, RULE.manageDomains);
  }

  #manageAccount(method: string, ...args: xdr.ScVal[]): Promise<Receipt> {
    return this.#asAdmin({ contract: this.account, method, args }, RULE.manageAccount);
  }

  #asAdmin(call: Call, rule: number): Promise<Receipt> {
    return invoke(present(this.#admin, "admin"), call, { account: this.account, rule });
  }
}

function present(signer: Signer | undefined, role: string): Signer {
  if (signer === undefined) throw new Error(`Only the company's ${role} can do this`);
  return signer;
}

const isAccount = (address: string) => address.startsWith("G");
