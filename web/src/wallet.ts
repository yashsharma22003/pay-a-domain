/** The visitor's own Varial wallet, as the clerk. */
import { getNetwork, isConnected, requestAccess, signTransaction } from "@stellar/varial-sdk";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import { NETWORK, type Signer } from "client";

/** Asks for the wallet's address. Throws what the visitor should do instead. */
export async function connectWallet(): Promise<string> {
  const { isConnected: installed } = await isConnected();
  if (!installed) {
    throw new Error("Install the Varial browser extension first, or use a test wallet.");
  }
  const access = await requestAccess();
  if (access.error) throw new Error("The wallet did not share its address.");
  const { networkPassphrase } = await getNetwork();
  if (networkPassphrase !== NETWORK) throw new Error("Switch the wallet to Test Net first.");
  return access.address;
}

export const walletSigner = (address: string): Signer => ({
  address,
  async sign(tx) {
    const { signedTxXdr, error } = await signTransaction(tx.toXdr(), {
      networkPassphrase: NETWORK,
      address,
    });
    if (error) throw new Error("The wallet did not sign the payment.");
    const signed = TransactionBuilder.fromXdr(signedTxXdr, NETWORK);
    if ("innerTransaction" in signed) throw new Error("The wallet changed the payment.");
    return signed;
  },
});
