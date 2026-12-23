/**
 * One visitor's test company. Its keys are created here, hold only test money
 * and stay in this browser.
 */
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import {
  Company,
  fund,
  issue,
  keySigner,
  mint,
  NETWORK,
  openAccount,
  type Root,
  sendClassic,
  type Signer,
  transfer,
  UNIT,
} from "client";
import type { TestDomains } from "./chains.ts";
import { connectWallet, walletSigner } from "./wallet.ts";

const STORAGE_PREFIX = "pay-a-domain/";
const OPENING_BALANCE = 1_000n * UNIT;
/** Stellar's own coin. Any address can receive it, unlike a new test dollar. */
const NATIVE = Asset.native();

export type Clerk = "test key" | "wallet";

export interface Session {
  root: Root;
  account: string;
  token: string;
  currency: string;
  clerk: { type: Clerk; address: string };
  /** What the test domains publish. The page plays the suppliers' DNS. */
  test: TestDomains;
  /** The supplier's domain, and one that looks like it. */
  supplier: string;
  lookalike: string;
  /** The supplier's current and next wallet, and the thief's. */
  wallets: { current: string; next: string; thief: string };
  secrets: { admin: string; anyone: string; clerk?: string };
}

export async function openSession(
  root: Root,
  clerkType: Clerk,
  onStep: (step: string) => void,
): Promise<Session> {
  const wallet = clerkType === "wallet" ? await connectWallet() : undefined;
  onStep("Creating test wallets");
  const [adminKey, clerkKey, anyoneKey] = [newKey(), newKey(), newKey()];
  const others = [newKey(), newKey(), newKey()] as const;
  const [current, next, thief] = others.map((key) => key.publicKey()) as [string, string, string];
  const clerk = wallet ?? clerkKey.publicKey();
  const funded = [adminKey, anyoneKey].map((key) => key.publicKey());
  await Promise.all([
    ...[...funded, current, next, thief].map(fund),
    // The visitor's own wallet may have test money already.
    fund(clerk).catch((error: unknown) => {
      if (wallet === undefined) throw error;
    }),
  ]);

  onStep("Opening the company's account");
  const [admin, anyone] = [keySigner(adminKey), keySigner(anyoneKey)];
  const asset = root === "demo" ? new Asset("TESTUSD", anyone.address) : NATIVE;
  const [token, account] = await Promise.all([
    root === "demo" ? issueTo(others, anyone, asset) : NATIVE.contractId(NETWORK),
    openAccount(root, admin, clerk, asset),
  ]);

  onStep("Putting test money in it");
  if (root === "demo") await mint(anyone, token, account, OPENING_BALANCE);
  else await transfer(anyone, token, account, OPENING_BALANCE);

  const run = Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const [supplier, lookalike] = [`acme-${run}.test`, `acrne-${run}.test`];
  return {
    root,
    account,
    token,
    currency: root === "demo" ? "TESTUSD" : "XLM",
    clerk: { type: clerkType, address: clerk },
    test: { [supplier]: current, [lookalike]: thief },
    supplier,
    lookalike,
    wallets: { current, next, thief },
    secrets: {
      admin: adminKey.secret(),
      anyone: anyoneKey.secret(),
      ...(wallet === undefined && { clerk: clerkKey.secret() }),
    },
  };
}

/** Issues the test dollar and lets the suppliers and the thief receive it. */
async function issueTo(holders: readonly [Keypair, ...Keypair[]], issuer: Signer, asset: Asset) {
  const [token] = await Promise.all([
    issue(issuer, asset),
    sendClassic(
      holders.map((key) => Operation.changeTrust({ asset, source: key.publicKey() })),
      [...holders],
    ),
  ]);
  return token;
}

const newKey = () => Keypair.random();

export function signers({ clerk, secrets }: Session) {
  const signer = (secret: string) => keySigner(Keypair.fromSecret(secret));
  return {
    admin: signer(secrets.admin),
    anyone: signer(secrets.anyone),
    clerk: secrets.clerk === undefined ? walletSigner(clerk.address) : signer(secrets.clerk),
  };
}

export function companyOf(session: Session): Company {
  return new Company({ ...session, ...signers(session) });
}

/** Keeps the company when the page is reloaded. */
export function save<T>(key: string, value: T | undefined): void {
  if (value === undefined) localStorage.removeItem(STORAGE_PREFIX + key);
  else localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
}

export function load<T>(key: string): T | undefined {
  const saved = localStorage.getItem(STORAGE_PREFIX + key);
  return saved === null ? undefined : (JSON.parse(saved) as T);
}
