import { type FormEvent, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import { deployment, openAccount, USDC } from "client";
import { ConnectWallet, Header } from "../components/Header.tsx";
import { PrepareWallet, useWalletState } from "../components/TestMoney.tsx";
import { ROOT } from "../dns.ts";
import { remember } from "../opened.ts";
import { duration, isAddress, short, units } from "../text.ts";
import { useAction } from "../useAction.ts";
import { companyUrl } from "../useRoute.ts";
import { useWallet } from "../wallet.tsx";

const CURRENCIES = { USDC, XLM: Asset.native() };
type Currency = keyof typeof CURRENCIES;

const WAIT = duration(Number(deployment.waitingPeriods[ROOT]) * 1000);

/** The admin's first step. The rules set here are kept by the contract. */
export function OpenPage() {
  const { signer } = useWallet();
  const wallet = useWalletState(signer);
  const { busy, error, run } = useAction();
  const [clerks, setClerks] = useState([""]);
  const [currency, setCurrency] = useState<Currency>("USDC");
  const [limit, setLimit] = useState("500");
  const named = clerks.filter((clerk) => clerk !== "");
  const valid =
    named.length > 0 && named.every(isAddress) && new Set(named).size === named.length && Number(limit) >= 0.01;

  function submit(event: FormEvent) {
    event.preventDefault();
    void run("Sign in your wallet. Stellar then creates the account", async () => {
      const account = await openAccount(ROOT, signer!, {
        clerks: named,
        asset: CURRENCIES[currency],
        dailyLimit: units(Number(limit)),
      });
      remember(account);
      location.hash = companyUrl(account);
    });
  }

  return (
    <div className="page">
      <Header />
      <main className="cheque">
        <form className="slip form" onSubmit={submit}>
          <div className="order">
            <h1>Open a company account</h1>
            <p>
              The account is a contract on Stellar. Admins decide which domains it may pay, clerks
              make the payments, and neither can send money anywhere else. A new supplier or a
              changed address can be paid {WAIT} after it is approved, which leaves time to stop it.
            </p>
            {signer ? (
              <>
                <p>
                  Your wallet <span className="address">{short(signer.address)}</span> becomes the
                  admin. Keep a backup of its recovery phrase: nobody can replace a lost admin.
                </p>
                <PrepareWallet signer={signer} usdc={false} wallet={wallet} />
              </>
            ) : (
              <ConnectWallet why="Connect the wallet that will be the company’s admin." />
            )}
          </div>
          <fieldset className="fields" disabled={signer === undefined || busy !== undefined}>
            <legend>Who can pay</legend>
            {clerks.map((clerk, i) => (
              // Rows are only added at the end, so the position identifies them.
              <label className="field" key={i}>
                {i === 0 ? "Wallet address of the clerk" : `Clerk ${i + 1}`}
                <input
                  value={clerk}
                  onChange={(event) =>
                    setClerks(clerks.map((old, j) => (j === i ? event.target.value.trim() : old)))
                  }
                  placeholder="G..."
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={clerk !== "" && !isAddress(clerk)}
                />
                {clerk !== "" && !isAddress(clerk) && (
                  <span>This is not a complete Stellar address.</span>
                )}
                {clerk !== "" && clerk === signer?.address && (
                  <span>
                    This is your own wallet. It works, but then one stolen key can both approve a
                    domain and pay it.
                  </span>
                )}
              </label>
            ))}
            <button type="button" className="link" onClick={() => setClerks([...clerks, ""])}>
              Add another clerk
            </button>
            <div className="field">
              <span id="currency">Money it holds</span>
              <div className="choices" role="radiogroup" aria-labelledby="currency">
                {(Object.keys(CURRENCIES) as Currency[]).map((name) => (
                  <label key={name}>
                    <input
                      type="radio"
                      name="currency"
                      checked={currency === name}
                      onChange={() => setCurrency(name)}
                    />
                    {name === "USDC" ? "USDC, issued by Circle on testnet" : "XLM, Stellar’s own coin"}
                  </label>
                ))}
              </div>
            </div>
            <label className="field">
              The most all clerks together can pay in a day, in {currency}
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={limit}
                onChange={(event) => setLimit(event.target.value)}
              />
              <span>The contract has no way to change this later.</span>
            </label>
            <button className="primary" disabled={!valid || wallet.state?.exists !== true}>
              {busy ? `${busy}…` : "Open the account"}
            </button>
            {error && <p role="alert">{error}</p>}
          </fieldset>
        </form>
      </main>
    </div>
  );
}
