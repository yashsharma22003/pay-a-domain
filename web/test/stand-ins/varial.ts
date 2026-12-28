/**
 * In place of Varial's SDK: a wallet that says yes to everything, unless the
 * test tells it to decline. The test gives each browser its own key. It proves
 * nothing about the real wallet.
 */
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORK } from "client";

const key = () => Keypair.fromSecret((globalThis as unknown as { walletKey: string }).walletKey);
const address = () => key().publicKey();

export const isConnected = async () => ({ isConnected: true });
export const requestAccess = async () => ({ address: address() });
export const getAddress = async () => ({ address: address() });
export const getNetwork = async () => ({ networkPassphrase: NETWORK });
export async function signTransaction(text: string) {
  if ((globalThis as unknown as { declines?: boolean }).declines) return { error: "declined" };
  const tx = TransactionBuilder.fromXdr(text, NETWORK);
  tx.sign(key());
  return { signedTxXdr: tx.toXdr() };
}
export class WatchWalletChanges {
  watch() {}
  stop() {}
}
