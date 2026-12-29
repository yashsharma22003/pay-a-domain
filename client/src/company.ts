/** A company's account on testnet: its domains, proofs and payments. */
import {
  Address,
  Asset,
  Networks,
  Operation,
  scValToNative,
  xdr,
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
  tryOut,
} from "./network.ts";
import { argsOf, type Proposal, propose } from "./proposal.ts";
import { RULE } from "./smart-account.ts";
import { address, bytes, contractMap, delegated, fromHex, i128, list, struct, symbol, text, u32 } from "./values.ts";

export { deployment };

/** Which root key the registry trusts: our public test key, or the real one. */
export type Root = "demo" | "real";

/** How long an address has to be known before it can be paid, in seconds. */
export type WaitingPeriod = keyof (typeof deployment.payeePolicies)["real"];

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
  /** When the domain signed the record. */
  signedAt: Date;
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

/** The same answer from a preview, so there is no transaction. */
export type Answer =
  | { allowed: true; hash?: undefined }
  | { allowed: false; reason: Reason; hash?: undefined };

export interface CompanyInit {
  account: string;
  token: string;
  /** The rule that lets clerks pay. A new daily limit comes with a new rule. */
  payRule?: number;
  /** Everyone who has to sign an admin's action. */
  admins?: string[];
  /** Who acts for the company here. A person has one role, or none. */
  admin?: Signer | undefined;
  clerk?: Signer | undefined;
}

/** What admins can do. */
export type AdminAction =
  | { type: "approve" | "stop"; domain: string }
  | { type: "add clerk"; address: string }
  | { type: "remove clerk"; id: number }
  /** Adds a rule with the new limit. The old rule still has to be removed. */
  | { type: "set limit"; limit: bigint; clerks: string[] }
  | { type: "remove limit"; rule: number };

export interface Opening {
  /** Admins besides the one who opens the account. */
  admins?: string[];
  clerks: string[];
  asset: Asset;
  /** The most the clerks can pay in a day, in units of 1/10,000,000. */
  dailyLimit: bigint;
  /** Fixed for good. The demo contracts have only the short one. */
  waitingPeriod: WaitingPeriod;
}

/** Creates the account. Its rules are fixed by the contract's constructor. */
export async function openAccount(
  root: Root,
  admin: Signer,
  { admins = [], clerks, asset, dailyLimit, waitingPeriod }: Opening,
): Promise<string> {
  const policies: Partial<Record<WaitingPeriod, string>> = deployment.payeePolicies[root];
  const policy = policies[waitingPeriod];
  if (policy === undefined) throw new Error(`No policy waits ${waitingPeriod} seconds`);
  const contracts = struct({
    payee_policy: address(policy),
    spending_limit: address(deployment.spendingLimit),
    token: address(asset.contractId(Networks.TESTNET)),
  });
  const { result } = await send(
    admin,
    Operation.createCustomContract({
      address: Address.fromString(admin.address),
      wasmHash: fromHex(deployment.accountWasmHash),
      salt: crypto.getRandomValues(new Uint8Array(32)),
      constructorArgs: [
        list(...[admin.address, ...admins].map(delegated)),
        list(...clerks.map(delegated)),
        contracts,
        perDay(dailyLimit),
      ],
    }),
  );
  return String(scValToNative(result!));
}

const perDay = (limit: bigint) =>
  struct({ period_ledgers: u32(LEDGERS_PER_DAY), spending_limit: i128(limit) });

const policies = new Map<string, Promise<string>>();

/** The payee policy of an account. It is fixed, so it is asked for only once. */
export function policyOf(account: string): Promise<string> {
  let policy = policies.get(account);
  if (policy === undefined) {
    policy = read({ contract: account, method: "payee_policy", args: [] }).then((value) =>
      String(scValToNative(value!)),
    );
    policies.set(account, policy);
    policy.catch(() => policies.delete(account));
  }
  return policy;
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
  return binding
    ? {
        address: binding.address,
        expiresAt: date(binding.expires_at),
        signedAt: date(binding.signed_at),
      }
    : undefined;
}

/** Tells an account which domain a proven address belongs to. Anyone may. */
export const link = async (sender: Signer, account: string, domain: string) =>
  invoke(sender, await policyCall("link", account, domain));

/**
 * Whom a domain stands for in an account now, or why it cannot be paid. Only a
 * preview of `link`, which unlike the contract's `payee` says what is missing.
 */
export async function payee(account: string, domain: string): Promise<Payee | Reason> {
  const call = await policyCall("link", account, domain);
  let found;
  try {
    found = scValToNative((await read(call))!);
  } catch (error) {
    const code = error instanceof Refused ? errorCode(error.events, call.contract) : undefined;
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

const policyCall = async (method: string, account: string, domain: string): Promise<Call> => ({
  contract: await policyOf(account),
  method,
  args: [address(account), text(domain)],
});

const date = (seconds: bigint) => new Date(Number(seconds) * 1000);

export class Company {
  readonly account: string;
  readonly token: string;
  readonly #payRule: number;
  readonly #admins: string[];
  readonly #admin: Signer | undefined;
  readonly #clerk: Signer | undefined;
  /**
   * Lets later refusals be put on the ledger. See `sendRefused`. Only between
   * G-accounts: a contract keeps its tokens in another kind of ledger entry.
   */
  #lastAllowed: { resources: xdr.SorobanTransactionData; recipient: string } | undefined;

  constructor({ account, token, payRule = RULE.pay, admins = [], admin, clerk }: CompanyInit) {
    this.account = account;
    this.token = token;
    this.#payRule = payRule;
    this.#admins = admins;
    this.#admin = admin;
    this.#clerk = clerk;
  }

  approve(domain: string): Promise<Receipt> {
    return this.manage({ type: "approve", domain });
  }

  /** Stops all payments to a domain at once, until it is approved again. */
  remove(domain: string): Promise<Receipt> {
    return this.manage({ type: "stop", domain });
  }

  /** Does what the account's only admin asks for. Takes effect at once. */
  async manage(action: AdminAction): Promise<Receipt> {
    const { call, rule } = await this.#callFor(action);
    return invoke(present(this.#admin, "admin"), call, { account: this.account, rule });
  }

  /** With several admins: signs the action, for the others to sign too. */
  async propose(action: AdminAction): Promise<Proposal> {
    const { call, rule } = await this.#callFor(action);
    return propose(present(this.#admin, "admin"), call, this.account, rule);
  }

  /** Whether an admin's signature is not enough without the others'. */
  get needsOthers(): boolean {
    return this.#admins.length > 1;
  }

  link(sender: Signer, domain: string): Promise<Receipt> {
    return link(sender, this.account, domain);
  }

  payee(domain: string): Promise<Payee | Reason> {
    return payee(this.account, domain);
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
    const { call, acting, policy } = await this.#payment(to, amount);
    try {
      const { hash, resources } = await invoke(clerk, call, acting);
      if (isAccount(to)) this.#lastAllowed = { resources, recipient: to };
      return { allowed: true, hash };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const reason = reasonFor(error.events, policy);
      if (reason === undefined) throw error;
      if (this.#lastAllowed === undefined || !isAccount(to)) return { allowed: false, reason };
      const { hash, events } = await sendRefused(clerk, call, acting, this.#lastAllowed, to);
      // The ledger has the last word on why.
      const onLedger = reasonFor(events, policy);
      if (onLedger === undefined) throw new Error(`${hash} failed for another reason`);
      return { allowed: false, reason: onLedger, hash };
    }
  }

  /**
   * What the account would answer if this clerk asked for a payment. The
   * network runs the account's own checks and sends nothing, so anyone may ask.
   */
  async wouldPay(clerk: string, to: string, amount: bigint): Promise<Answer> {
    const { call, acting, policy } = await this.#payment(to, amount);
    try {
      await tryOut(clerk, call, acting);
      return { allowed: true };
    } catch (error) {
      const reason = error instanceof Refused ? reasonFor(error.events, policy) : undefined;
      if (reason === undefined) throw error;
      return { allowed: false, reason };
    }
  }

  async #payment(to: string, amount: bigint) {
    return {
      call: {
        contract: this.token,
        method: "transfer",
        args: [address(this.account), address(to), i128(amount)],
      },
      acting: { account: this.account, rule: this.#payRule },
      policy: await policyOf(this.account),
    };
  }

  /** The contract call for an action, and the rule that allows it. */
  async #callFor(action: AdminAction): Promise<{ call: Call; rule: number }> {
    const manage = (method: string, ...args: xdr.ScVal[]) => ({
      call: { contract: this.account, method, args },
      rule: RULE.manageAccount,
    });
    switch (action.type) {
      case "approve":
      case "stop": {
        const method = action.type === "approve" ? "approve_domain" : "remove_domain";
        return { call: await policyCall(method, this.account, action.domain), rule: RULE.manageDomains };
      }
      case "add clerk":
        return manage("add_signer", u32(this.#payRule), delegated(action.address));
      case "remove clerk":
        return manage("remove_signer", u32(this.#payRule), u32(action.id));
      case "set limit":
        return manage(
          "add_context_rule",
          list(symbol("CallContract"), address(this.token)),
          text("pay"),
          xdr.ScVal.scvVoid(),
          list(...action.clerks.map(delegated)),
          contractMap({
            [await policyOf(this.account)]: xdr.ScVal.scvVoid(),
            [deployment.spendingLimit]: perDay(action.limit),
          }),
        );
      case "remove limit":
        return manage("remove_context_rule", u32(action.rule));
    }
  }
}

/** What a proposal would do. Nothing, if this app would not have made it. */
export async function actionOf({ account, call, rule }: Proposal): Promise<AdminAction | undefined> {
  const args = argsOf(call);
  if (rule === RULE.manageDomains && call.contract === (await policyOf(account))) {
    const [forAccount, domain] = args;
    if (forAccount !== account || typeof domain !== "string") return undefined;
    if (call.method === "approve_domain") return { type: "approve", domain };
    if (call.method === "remove_domain") return { type: "stop", domain };
  }
  if (rule !== RULE.manageAccount || call.contract !== account) return undefined;
  const [first, second] = args;
  if (typeof first === "number" && first < RULE.pay) return undefined;
  switch (call.method) {
    case "add_signer":
      return Array.isArray(second) && second[0] === "Delegated"
        ? { type: "add clerk", address: String(second[1]) }
        : undefined;
    case "remove_signer":
      return { type: "remove clerk", id: Number(second) };
    case "remove_context_rule":
      return { type: "remove limit", rule: Number(first) };
    case "add_context_rule": {
      const [, , , signers, limits] = args as [unknown, unknown, unknown, unknown[][], Limits];
      const limit = limits[deployment.spendingLimit]?.spending_limit;
      if (limit === undefined || !((await policyOf(account)) in limits)) return undefined;
      return { type: "set limit", limit, clerks: signers.map(([, address]) => String(address)) };
    }
    default:
      return undefined;
  }
}
type Limits = Record<string, { spending_limit: bigint } | null>;

function reasonFor(events: xdr.DiagnosticEvent[], policy: string): Reason | undefined {
  const code = errorCode(events, policy) ?? errorCode(events, deployment.spendingLimit) ?? 0;
  return REASONS[code as keyof typeof REASONS];
}

function present(signer: Signer | undefined, role: string): Signer {
  if (signer === undefined) throw new Error(`Only the company's ${role} can do this`);
  return signer;
}

const isAccount = (address: string) => address.startsWith("G");
