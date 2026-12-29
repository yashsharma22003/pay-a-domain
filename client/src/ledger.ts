/**
 * Everything the public ledger says about a company. Needs no wallet and
 * trusts no server of ours: any browser that opens the same account sees this.
 */
import { Contract, Operation, rpc, scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";
import { deployment, LEDGERS_PER_DAY, policyOf, type Root, USDC } from "./company.ts";
import {
  accountOf,
  latestLedger,
  NETWORK,
  patient,
  read,
  Refused,
  sendOwn,
  server,
  type Signer,
} from "./network.ts";
import { RULE } from "./smart-account.ts";
import { address, list, symbol, toHex, u32 } from "./values.ts";

export interface Clerk {
  /** The account's own number for this person. */
  id: number;
  address: string;
}

export interface CompanyRecord {
  account: string;
  token: string;
  /** Every one of them has to sign an admin action. */
  admins: string[];
  /** Each of them can pay alone. */
  clerks: Clerk[];
  balance: bigint;
  dailyLimit: bigint;
  /** The rule that clerks pay under. */
  payRule: number;
  /** Rules with earlier limits. They count too until an admin removes them. */
  oldPayRules: number[];
  /** Paid in the last 24 hours, which counts towards the limit. */
  spent: bigint;
  /** In milliseconds. */
  waitingPeriod: number;
}

/** Something the payee policy recorded about an account. */
export type CompanyEvent = {
  id: string;
  time: Date;
  hash: string;
  domain: string;
} & (
  | { type: "approved" | "removed" }
  | { type: "linked"; address: string }
  | { type: "paid"; address: string; amount: bigint }
);

const EVENT_TYPES: Record<string, CompanyEvent["type"]> = {
  domain_approved: "approved",
  domain_removed: "removed",
  linked: "linked",
  payment_allowed: "paid",
};

/** The address does not lead to an account that this app can vouch for. */
export class NotACompany extends Error {}
const NOTHING_HERE = "There is no company account at this address.";

/**
 * Reads a company's rules. Refuses any contract but ours: a link to some other
 * contract could show a visitor whatever its author likes.
 */
export async function readCompany(root: Root, account: string): Promise<CompanyRecord> {
  if ((await wasmHash(account)) !== deployment.accountWasmHash) {
    throw new NotACompany(NOTHING_HERE);
  }
  const ask = async (contract: string, method: string, ...args: xdr.ScVal[]) =>
    scValToNative((await read({ contract, method, args }))!);
  const policy = await policyOf(account);
  if (!Object.values(deployment.payeePolicies[root]).includes(policy)) {
    throw new NotACompany("This account uses another payee policy, which this app does not know.");
  }

  const rules = await contextRules(account);
  const manage = rules.find(({ id }) => id === RULE.manageDomains);
  // A new daily limit comes as a new rule, and then the old one is removed.
  const payRules = rules.filter(({ id }) => id >= RULE.pay);
  const pay = payRules.at(-1);
  if (manage === undefined || pay === undefined) {
    throw new NotACompany("The rules of this account were changed in a way this app cannot show.");
  }
  const token = pay.context_type[1]!;
  for (const { policies, context_type } of payRules) {
    if (!policies.includes(policy) || !policies.includes(deployment.spendingLimit) || context_type[1] !== token) {
      throw new NotACompany("The payments of this account do not follow the rules this app shows.");
    }
  }
  const [limit, waitingPeriod, balance, sequence] = await Promise.all([
    ask(deployment.spendingLimit, "get_spending_limit_data", u32(pay.id), address(account)),
    ask(policy, "waiting_period"),
    ask(token, "balance", address(account)),
    latestLedger(),
  ]);
  const recent = limit.spending_history.filter(
    (entry: { ledger_sequence: number }) => entry.ledger_sequence > sequence - LEDGERS_PER_DAY,
  );
  return {
    account,
    token,
    admins: manage.signers.map(signerAddress),
    payRule: pay.id,
    oldPayRules: payRules.slice(0, -1).map(({ id }) => id),
    clerks: pay.signers.map((signer, i) => ({
      id: pay.signer_ids[i]!,
      address: signerAddress(signer),
    })),
    balance,
    dailyLimit: limit.spending_limit,
    spent: recent.reduce((sum: bigint, { amount }: { amount: bigint }) => sum + amount, 0n),
    waitingPeriod: Number(waitingPeriod) * 1000,
  };
}

interface ContextRule {
  id: number;
  /** `["CallContract", "C..."]` for every rule of these accounts. */
  context_type: string[];
  signers: unknown[][];
  signer_ids: number[];
  policies: string[];
}

/** An account's rules. Their IDs only go up, and a removed one leaves a gap. */
async function contextRules(account: string): Promise<ContextRule[]> {
  const count = Number(
    scValToNative((await read({ contract: account, method: "get_context_rules_count", args: [] }))!),
  );
  const rules: ContextRule[] = [];
  for (let next = 0; rules.length < count; ) {
    const ids = Array.from({ length: count - rules.length }, (_, i) => next + i);
    const found = await Promise.all(
      ids.map((id) =>
        read({ contract: account, method: "get_context_rule", args: [u32(id)] }).then(
          (rule) => scValToNative(rule!) as ContextRule,
          (error: unknown) => {
            if (error instanceof Refused) return undefined;
            throw error;
          },
        ),
      ),
    );
    rules.push(...found.filter((rule) => rule !== undefined));
    next += ids.length;
  }
  return rules;
}

/** `["Delegated", "G..."]`. Other kinds of key have no Stellar address. */
const signerAddress = ([, address]: unknown[]) => String(address);

/**
 * What happened to an account in the last seven days, oldest first. Public
 * nodes keep events no longer than that.
 */
export async function companyHistory(account: string): Promise<CompanyEvent[]> {
  if (!StrKey.isValidContract(account)) throw new NotACompany(NOTHING_HERE);
  const about = address(account).toXdr("base64");
  const events = await allEvents(await policyOf(account), ["*", about, "*"]);
  return events.flatMap((event) => {
    const [name, , domain] = event.topic.map((topic) => scValToNative(topic));
    const type = EVENT_TYPES[name];
    if (type === undefined) return [];
    const { id, txHash: hash } = event;
    return [{ id, hash, time: new Date(event.ledgerClosedAt), type, domain, ...scValToNative(event.value) }];
  });
}

/** Ledgers that a node searches for one request. */
const SEARCHED_LEDGERS = 10_000;
const PAGE = 1_000;

/** What earlier searches found, and the ledger they reached. */
const searched = new Map<string, { events: rpc.Api.EventResponse[]; upTo: number }>();
/** Nodes behind one address can be a few ledgers apart, so those are searched twice. */
const OVERLAP = 20;

/** Searches everything a node keeps, in parallel, and later only what is new. */
async function allEvents(contract: string, topics: string[]): Promise<rpc.Api.EventResponse[]> {
  const key = [contract, ...topics].join();
  const known = searched.get(key) ?? { events: [], upTo: 0 };
  const { oldestLedger, latestLedger: newest } = await patient(() => server.getHealth());
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [contract], topics: [topics] },
  ];
  // The oldest ledgers can disappear while the requests are on their way.
  const first = Math.max(oldestLedger + 50, known.upTo - OVERLAP);
  const starts = [];
  for (let start = first; start <= newest; start += SEARCHED_LEDGERS) starts.push(start);
  const parts = await Promise.all(
    starts.map(async (startLedger) => {
      const endLedger = Math.min(startLedger + SEARCHED_LEDGERS, newest + 1);
      const found = [];
      let page = await patient(() => server.getEvents({ filters, startLedger, endLedger, limit: PAGE }));
      for (;;) {
        found.push(...page.events);
        if (page.events.length < PAGE) return found;
        const { cursor } = page;
        page = await patient(() => server.getEvents({ filters, cursor, limit: PAGE }));
      }
    }),
  );
  // A full page can run on into the next part.
  const all = new Map([...known.events, ...parts.flat()].map((event) => [event.id, event]));
  const events = [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  searched.set(key, { events, upTo: Math.max(newest, known.upTo) });
  return events;
}

/** The domain an account knows an address by. Payments need this entry. */
export async function linkedDomain(account: string, to: string): Promise<string | undefined> {
  const key = list(symbol("Domain"), address(account), address(to));
  try {
    const policy = await policyOf(account);
    const { val } = await patient(() =>
      server.getContractData(policy, key, rpc.Durability.Persistent),
    );
    return val.type === "contractData" ? scValToNative(val.contractData.val) : undefined;
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
}

const isNotFound = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === 404;

async function wasmHash(contract: string): Promise<string | undefined> {
  if (!StrKey.isValidContract(contract)) return undefined;
  const { entries } = await patient(() =>
    server.getLedgerEntries(new Contract(contract).getFootprint()),
  );
  const data = entries[0]?.val;
  if (data?.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") {
    return undefined;
  }
  const { executable } = data.contractData.val.instance;
  return executable.type === "contractExecutableWasm" ? toHex(executable.wasmHash.toXdr()) : undefined;
}

/** Whether an address can receive a token now. Smart wallets always can. */
export async function canReceive(token: string, to: string): Promise<boolean> {
  try {
    await read({ contract: token, method: "balance", args: [address(to)] });
    return true;
  } catch (error) {
    if (error instanceof Refused) return false;
    throw error;
  }
}

/** Whether a wallet's account exists, which it does once it has some XLM. */
export const exists = (wallet: string): Promise<boolean> =>
  accountOf(wallet).then(
    () => true,
    (error: unknown) => {
      if (error instanceof Error && /not found/i.test(error.message)) return false;
      throw error;
    },
  );

/** Lets the signer's wallet hold USDC. Stellar asks every wallet to agree. */
export const acceptUsdc = (signer: Signer): Promise<string> =>
  sendOwn(signer, Operation.changeTrust({ asset: USDC }));
