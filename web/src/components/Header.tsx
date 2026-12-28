import type { ReactNode } from "react";
import { WALLET_SITE, useWallet } from "../wallet.tsx";
import { short } from "../text.ts";

/** The name, the links of the page, and the visitor's wallet. */
export function Header({ children }: { children?: ReactNode }) {
  const { signer, disconnect } = useWallet();
  return (
    <header className="bar">
      <a className="wordmark" href="#/">
        Pay a Domain
      </a>
      <nav>
        {children}
        <span className="network">Stellar testnet, test money only</span>
        {signer && (
          <span>
            Your wallet <span className="address">{short(signer.address)}</span>{" "}
            <button className="link" onClick={disconnect}>
              Disconnect
            </button>
          </span>
        )}
      </nav>
    </header>
  );
}

/** Asks for a wallet where one is needed, and says why. */
export function ConnectWallet({ why, primary = true }: { why?: string; primary?: boolean }) {
  const { signer, connect, connecting, error, missing } = useWallet();
  if (signer) return null;
  return (
    <div className="connect">
      {why && <p>{why}</p>}
      <button
        type="button"
        className={primary ? "primary" : ""}
        disabled={connecting}
        onClick={() => void connect()}
      >
        {connecting ? "Waiting for your wallet…" : "Connect Varial"}
      </button>
      {error && (
        <p role="alert">
          {error}{" "}
          {missing && (
            <>
              <a href={WALLET_SITE}>Get it</a>, or use a computer if this is a phone.
            </>
          )}
        </p>
      )}
    </div>
  );
}
