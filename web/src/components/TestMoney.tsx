import { useCallback, useEffect, useState } from "react";
import { acceptUsdc, canReceive, exists, fund, NETWORK, type Signer, USDC } from "client";
import { useAction } from "../useAction.ts";

/** Circle's own faucet. It sends to a wallet, not to a company account. */
export const USDC_FAUCET = "https://faucet.circle.com";

export interface WalletState {
  exists: boolean;
  usdc: boolean;
}

/** Whether the wallet can pay network fees and hold USDC. */
export function useWalletState(signer: Signer | undefined) {
  const [state, setState] = useState<WalletState>();
  const load = useCallback(async () => {
    if (signer === undefined) return setState(undefined);
    const { address } = signer;
    const [there, usdc] = await Promise.all([
      exists(address),
      canReceive(USDC.contractId(NETWORK), address),
    ]);
    setState({ exists: there, usdc });
  }, [signer]);
  useEffect(() => {
    load().catch(console.error);
  }, [load]);
  return { state, load };
}

/** Gets a new wallet ready: test XLM for fees, and permission to hold USDC. */
export function PrepareWallet({
  signer,
  usdc,
  wallet: { state, load },
}: {
  signer: Signer;
  /** Whether it needs USDC for what it is about to do. */
  usdc: boolean;
  wallet: ReturnType<typeof useWalletState>;
}) {
  const { busy, error, run } = useAction();
  if (state === undefined || (state.exists && (state.usdc || !usdc))) return null;
  return (
    <div className="prepare">
      {state.exists ? (
        <>
          <p>Your wallet does not accept USDC yet. Every Stellar wallet has to allow it once.</p>
          <button
            type="button"
            disabled={busy !== undefined}
            onClick={() => run("Sign in your wallet", () => acceptUsdc(signer).then(load))}
          >
            {busy ? `${busy}…` : "Allow USDC"}
          </button>
        </>
      ) : (
        <>
          <p>Your wallet is new on testnet. It needs some test XLM for network fees.</p>
          <button
            type="button"
            disabled={busy !== undefined}
            onClick={() => run("Asking Stellar’s faucet", () => fund(signer.address).then(load))}
          >
            {busy ? `${busy}…` : "Get test XLM"}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
