/**
 * What an account paid before the public node's last seven days. Horizon,
 * Stellar's older public server, keeps that. It lists payments by the person
 * who signed them, so this asks for each clerk of the account.
 */
import { Asset } from "@stellar/stellar-sdk";
import { payee, UNIT } from "./company.ts";
import { type CompanyEvent, type CompanyRecord, linkedDomain } from "./ledger.ts";
import { NETWORK, patient } from "./network.ts";

const HORIZON = "https://horizon-testnet.stellar.org";
const PAGE = 200;
/** Enough for any account on testnet, and an end to the search. */
const MOST_PAGES = 10;

export interface Past {
  /** The oldest first. A clerk who was removed is not asked for. */
  payments: CompanyEvent[];
  /** Paid domains that the account no longer approves. */
  stopped: string[];
}

interface Transfer {
  type: string;
  from?: string;
  to?: string;
  amount: string;
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
}

/** The parts of Horizon's answer that are used here. */
interface Operation {
  id: string;
  created_at: string;
  transaction_hash: string;
  asset_balance_changes?: Transfer[];
}

export async function pastOf({ account, token, clerks }: CompanyRecord): Promise<Past> {
  const operations = (await Promise.all(clerks.map(({ address }) => signedBy(address)))).flat();
  const found = paidBy(account, token, operations);
  // The account still knows which domain each address belonged to.
  const addresses = [...new Set(found.map(({ to }) => to))];
  const domains = new Map(
    await Promise.all(addresses.map(async (to) => [to, await linkedDomain(account, to)] as const)),
  );
  const payments = found.flatMap(({ to, ...payment }): CompanyEvent[] => {
    const domain = domains.get(to);
    return domain === undefined ? [] : [{ ...payment, type: "paid", domain, address: to }];
  });
  const paid = [...new Set(payments.map(({ domain }) => domain))];
  const states = await Promise.all(paid.map((domain) => payee(account, domain)));
  return { payments, stopped: paid.filter((_, i) => states[i] === "DomainNotApproved") };
}

/** What an account paid in its own token, among everything its clerks signed. */
export function paidBy(account: string, token: string, operations: Operation[]) {
  return operations
    .flatMap(({ id, created_at, transaction_hash: hash, asset_balance_changes = [] }) =>
      asset_balance_changes
        .filter(({ type, from }) => type === "transfer" && from === account)
        .filter((transfer) => contractOf(transfer) === token)
        .map(({ to, amount }) => ({
          id,
          hash,
          time: new Date(created_at),
          to: to!,
          amount: inUnits(amount),
        })),
    )
    .sort((a, b) => a.time.getTime() - b.time.getTime());
}

async function signedBy(person: string): Promise<Operation[]> {
  const operations: Operation[] = [];
  let cursor = "";
  for (let page = 0; page < MOST_PAGES; page++) {
    const url = `${HORIZON}/accounts/${person}/payments?order=desc&limit=${PAGE}&cursor=${cursor}`;
    const response = await patient(() => fetch(url, { signal: AbortSignal.timeout(10_000) }));
    // Someone who has not used Stellar yet has signed nothing.
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`Horizon answered with status ${response.status}`);
    const { records } = (await response.json())._embedded as { records: Operation[] };
    operations.push(...records);
    if (records.length < PAGE) break;
    cursor = records.at(-1)!.id;
  }
  return operations;
}

function contractOf({ asset_type, asset_code, asset_issuer }: Transfer): string {
  const asset = asset_type === "native" ? Asset.native() : new Asset(asset_code!, asset_issuer);
  return asset.contractId(NETWORK);
}

/** Horizon writes "25.0000000". All assets here have seven decimals. */
function inUnits(amount: string): bigint {
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole!) * UNIT + BigInt(fraction.padEnd(7, "0"));
}
