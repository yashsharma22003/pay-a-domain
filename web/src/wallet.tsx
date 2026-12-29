/**
 * The visitor's own wallet. The app never holds a key: it asks the wallet for
 * an address, and later for each signature.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getAddress, getNetwork, isConnected, requestAccess, signAuthEntry, signTransaction, WatchWalletChanges } from "@stellar/varial-sdk";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORK, type Signer } from "client";
import { explain } from "./text.ts";

/** The extension by the Stellar Development Foundation. varial.app is somebody else. */
export const WALLET_SITE = "https://chromewebstore.google.com/detail/bcacfldlkkdogcmkkibnjlakofdplcbk";
/** Remembers only that the visitor connected, so that a reload stays connected. */
const CONNECTED = "pay-a-domain/connected";

interface Wallet {
  signer: Signer | undefined;
  error: string | undefined;
  /** There is no wallet in this browser. */
  missing: boolean;
  connecting: boolean;
  connect(): Promise<void>;
  disconnect(): void;
}

const WalletContext = createContext<Wallet | undefined>(undefined);

export function useWallet(): Wallet {
  return useContext(WalletContext)!;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string>();
  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(undefined);
    try {
      const { isConnected: installed } = await isConnected();
      setMissing(!installed);
      if (!installed) throw new Error("There is no Varial wallet in this browser.");
      setAddress(await askForAddress());
      localStorage.setItem(CONNECTED, "yes");
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(CONNECTED);
    setAddress(undefined);
    setError(undefined);
  }, []);

  // Asks only for what the wallet already shares, so nothing pops up.
  useEffect(() => {
    if (localStorage.getItem(CONNECTED) === null) return;
    sharedAddress().then(setAddress, console.error);
  }, []);

  // The visitor can switch accounts or networks in the wallet at any time.
  const connected = address !== undefined;
  useEffect(() => {
    if (!connected) return;
    const watcher = new WatchWalletChanges(2000);
    watcher.watch(({ address, networkPassphrase }) => {
      if (address === "") return;
      if (networkPassphrase === NETWORK) return setAddress(address);
      setAddress(undefined);
      setError(WRONG_NETWORK);
    });
    return () => watcher.stop();
  }, [connected]);

  const signer = useMemo(() => (address === undefined ? undefined : signerFor(address)), [address]);
  const wallet = { signer, error, missing, connecting, connect, disconnect };
  return <WalletContext value={wallet}>{children}</WalletContext>;
}

const WRONG_NETWORK = "The wallet is on another network. In Varial, open Settings, then Network, and choose Test Net. Then connect it again.";

/** Throws what the visitor should do instead. */
async function askForAddress(): Promise<string> {
  const access = await requestAccess();
  if (access.error) throw new Error("The wallet did not share its address.");
  const { networkPassphrase } = await getNetwork();
  if (networkPassphrase !== NETWORK) throw new Error(WRONG_NETWORK);
  return access.address;
}

async function sharedAddress(): Promise<string | undefined> {
  const [{ address }, { networkPassphrase }] = await Promise.all([getAddress(), getNetwork()]);
  return address !== "" && networkPassphrase === NETWORK ? address : undefined;
}

const signerFor = (address: string): Signer => ({
  address,
  async sign(tx) {
    const { signedTxXdr, error } = await signTransaction(tx.toXdr(), {
      networkPassphrase: NETWORK,
      address,
    });
    if (error) throw new Error("You did not sign this in your wallet, so nothing was sent.");
    const signed = TransactionBuilder.fromXdr(signedTxXdr, NETWORK);
    if ("innerTransaction" in signed || toHex(signed.hash()) !== toHex(tx.hash())) {
      throw new Error("The wallet changed the transaction, so it was not sent.");
    }
    return signed;
  },
  async signEntry(preimage) {
    const { signedAuthEntry, error } = await signAuthEntry(preimage, {
      networkPassphrase: NETWORK,
      address,
    });
    if (error || !signedAuthEntry) throw new Error("You did not sign this in your wallet.");
    return Uint8Array.from(atob(signedAuthEntry), (letter) => letter.charCodeAt(0));
  },
});

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16)).join();
