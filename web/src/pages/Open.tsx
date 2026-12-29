import { type FormEvent, useState } from "react";
import { Asset } from "@stellar/stellar-sdk";
import { deployment, openAccount, USDC, type WaitingPeriod } from "client";
import { ConnectWallet, Header } from "../components/Header.tsx";
import { PrepareWallet, useWalletState } from "../components/TestMoney.tsx";
import { WalletAddresses } from "../components/WalletAddresses.tsx";
import { ROOT } from "../dns.ts";
import { remember } from "../opened.ts";
import { isAddress, isPersonal, short, units } from "../text.ts";
import { useAction } from "../useAction.ts";
import { companyUrl } from "../useRoute.ts";
import { useWallet } from "../wallet.tsx";

const CURRENCIES = { USDC, XLM: Asset.native() };
type Currency = keyof typeof CURRENCIES;

const WAITS: [WaitingPeriod, string][] = [
  ["86400", "One day, for a real company"],
  ["60", "60 seconds, to try it out"],
];
/** The browser test runs on contracts that have only the short one. */
const OFFERED = WAITS.filter(([seconds]) => seconds in deployment.payeePolicies[ROOT]);

/** The admin's first step. The rules set here are kept by the contract. */
export function OpenPage() {
  const { signer } = useWallet();
  const wallet = useWalletState(signer);
  const { busy, error, run } = useAction();
  const [clerks, setClerks] = useState([""]);
  const [currency, setCurrency] = useState<Currency>("USDC");
  const [limit, setLimit] = useState("500");
  const [admins, setAdmins] = useState<string[]>([]);
  const [waitingPeriod, setWaitingPeriod] = useState<WaitingPeriod>(OFFERED[0]![0]);
  const others = admins.filter((admin) => admin !== "");
  const named = clerks.filter((clerk) => clerk !== "");
  const areWallets = (list: string[]) => list.every(isAddress) && new Set(list).size === list.length;
  const valid =
    named.length > 0 &&
    areWallets(named) &&
    signer !== undefined &&
    areWallets([signer.address, ...others]) &&
    others.every(isPersonal) &&
    Number(limit) >= 0.01;

  function submit(event: FormEvent) {
    event.preventDefault();
    void run("Sign in your wallet. Stellar then creates the account", async () => {
      const account = await openAccount(ROOT, signer!, {
        admins: others,
        clerks: named,
        asset: CURRENCIES[currency],
        dailyLimit: units(Number(limit)),
        waitingPeriod,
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
              changed address has to wait before it can be paid, which leaves time to stop it.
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
            <WalletAddresses
              value={clerks}
              onChange={setClerks}
              label={(i) => (i === 0 ? "Wallet address of the clerk" : `Clerk ${i + 1}`)}
              more="Add another clerk"
              remark={(address) =>
                address === signer?.address && (
                  <span>
                    This is your own wallet. It works, but then one stolen key can both approve a
                    domain and pay it.
                  </span>
                )
              }
            />
            <WalletAddresses
              value={admins}
              onChange={setAdmins}
              label={(i) => `Admin ${i + 2}`}
              more={admins.length === 0 ? "Add an admin who has to agree" : "Add another admin"}
              remark={(address) =>
                address === signer?.address ? (
                  <span>You are an admin already.</span>
                ) : (
                  !isPersonal(address) && <span>An admin needs a wallet whose address starts with G.</span>
                )
              }
            />
            {admins.length > 0 && (
              <p className="note">
                Then every admin has to sign every approval, each with their own wallet. If one of
                them loses their key, nobody can approve anything any more.
              </p>
            )}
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
              <span>Admins can change this later.</span>
            </label>
            <div className="field">
              <span id="wait">How long a new supplier or a changed address has to wait</span>
              <div className="choices" role="radiogroup" aria-labelledby="wait">
                {OFFERED.map(([seconds, meaning]) => (
                  <label key={seconds}>
                    <input
                      type="radio"
                      name="wait"
                      checked={waitingPeriod === seconds}
                      onChange={() => setWaitingPeriod(seconds)}
                    />
                    {meaning}
                  </label>
                ))}
              </div>
              <span>This is the time to notice a false address. It cannot be changed later.</span>
            </div>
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
