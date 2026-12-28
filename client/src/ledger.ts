/**
 * Everything the public ledger says about a company. Needs no wallet and
 * trusts no server of ours: any browser that opens the same account sees this.
 */
import { Contract, Operation, rpc, scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";
import { deployment, LEDGERS_PER_DAY, type Root, USDC } from "./company.ts";
import { accountOf, NETWORK, read, Refused, sendOwn, server, type Signer } from "./network.ts";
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
  const policy = await ask(account, "payee_policy");
  if (policy !== deployment.payeePolicies[root]) {
    throw new NotACompany("This account uses another payee policy, which this app does not know.");
  }

  const rule = (id: number) => ask(account, "get_context_rule", u32(id));
  const [manage, pay] = await Promise.all([rule(RULE.manageDomains), rule(RULE.pay)]);
  if (!pay.policies.includes(policy) || !pay.policies.includes(deployment.spendingLimit)) {
    throw new NotACompany("The payments of this account do not follow the rules this app shows.");
  }
  const token: string = pay.context_type[1];
  const [limit, waitingPeriod, balance, { sequence }] = await Promise.all([
    ask(deployment.spendingLimit, "get_spending_limit_data", u32(RULE.pay), address(account)),
    ask(policy, "waiting_period"),
    ask(token, "balance", address(account)),
    server.getLatestLedger(),
  ]);
  const recent = limit.spending_history.filter(
    (entry: { ledger_sequence: number }) => entry.ledger_sequence > sequence - LEDGERS_PER_DAY,
  );
  return {
    account,
    token,
    admins: manage.signers.map(signerAddress),
    clerks: pay.signers.map((signer: unknown[], i: number) => ({
      id: pay.signer_ids[i],
      address: signerAddress(signer),
    })),
    balance,
    dailyLimit: limit.spending_limit,
    spent: recent.reduce((sum: bigint, { amount }: { amount: bigint }) => sum + amount, 0n),
    waitingPeriod: Number(waitingPeriod) * 1000,
  };
}

/** `["Delegated", "G..."]`. Other kinds of key have no Stellar address. */
const signerAddress = ([, address]: unknown[]) => String(address);

/**
 * What happened to an account in the last seven days, oldest first. Public
 * nodes keep events no longer than that.
 */
export async function companyHistory(root: Root, account: string): Promise<CompanyEvent[]> {
  if (!StrKey.isValidContract(account)) throw new NotACompany(NOTHING_HERE);
  const about = address(account).toXdr("base64");
  const events = await allEvents(deployment.payeePolicies[root], ["*", about, "*"]);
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

/** Searches everything a node keeps, in parallel. */
async function allEvents(contract: string, topics: string[]): Promise<rpc.Api.EventResponse[]> {
  const { oldestLedger, latestLedger } = await server.getHealth();
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [contract], topics: [topics] },
  ];
  // The oldest ledgers can disappear while the requests are on their way.
  const first = oldestLedger + 50;
  const starts = [];
  for (let start = first; start <= latestLedger; start += SEARCHED_LEDGERS) starts.push(start);
  const parts = await Promise.all(
    starts.map(async (startLedger) => {
      const endLedger = Math.min(startLedger + SEARCHED_LEDGERS, latestLedger + 1);
      const found = [];
      let page = await server.getEvents({ filters, startLedger, endLedger, limit: PAGE });
      for (;;) {
        found.push(...page.events);
        if (page.events.length < PAGE) return found;
        page = await server.getEvents({ filters, cursor: page.cursor, limit: PAGE });
      }
    }),
  );
  // A full page can run on into the next part.
  const all = new Map(parts.flat().map((event) => [event.id, event]));
  return [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The domain an account knows an address by. Payments need this entry. */
export async function linkedDomain(root: Root, account: string, to: string): Promise<string | undefined> {
  const key = list(symbol("Domain"), address(account), address(to));
  try {
    const { val } = await server.getContractData(
      deployment.payeePolicies[root],
      key,
      rpc.Durability.Persistent,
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
  const { entries } = await server.getLedgerEntries(new Contract(contract).getFootprint());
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
