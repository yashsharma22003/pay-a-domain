import { useEffect, useRef, useState } from "react";
import type { CompanyRecord } from "client";
import { ForOthers } from "../components/ForOthers.tsx";
import { ConnectWallet, Header } from "../components/Header.tsx";
import { People } from "../components/People.tsx";
import { Payments } from "../components/Payments.tsx";
import { PaymentSlip } from "../components/PaymentSlip.tsx";
import { Progress } from "../components/Progress.tsx";
import { CopyButton } from "../components/Share.tsx";
import { PrepareWallet, USDC_FAUCET, useWalletState } from "../components/TestMoney.tsx";
import { remember } from "../opened.ts";
import { contractUrl, currencyOf, duration, money } from "../text.ts";
import { useNow } from "../useNow.ts";
import { type CompanyView, domainsOf, useCompany } from "../useCompany.ts";
import { companyUrl, shareable } from "../useRoute.ts";
import { useWallet } from "../wallet.tsx";

/**
 * One company, for everybody: a visitor sees what the ledger says, and the
 * connected wallet decides which buttons appear. The contract decides what
 * they can do.
 */
export function CompanyPage({ account, payee: linked }: { account: string; payee: string }) {
  const company = useCompany(account);
  const { record, problem } = company;
  const [payee, setPayee] = useState(linked);
  const cheque = useRef<HTMLDivElement>(null);
  useEffect(() => setPayee(linked), [linked]);
  useEffect(() => {
    if (record) remember(record.account);
  }, [record?.account]);

  if (record === undefined) {
    return (
      <div className="page">
        <Header />
        <main>
          <p role={problem ? "alert" : "status"}>{problem ?? "Reading the company from the ledger…"}</p>
        </main>
      </div>
    );
  }
  const show = (domain: string) => {
    setPayee(domain);
    if (cheque.current!.getBoundingClientRect().top < 0) cheque.current!.scrollIntoView();
  };
  return (
    <div className="page">
      <Header>
        <a href={contractUrl(account)}>
          {money(record.balance)} {currencyOf(record.token)} in the account
        </a>
      </Header>
      {problem && <p role="alert">{problem} What you see is from a moment ago.</p>}
      <main className="cheque" ref={cheque}>
        <PaymentSlip company={company} record={record} payee={payee} onPayee={setPayee} />
        <Payments company={company} record={record} />
      </main>
      <aside className="outside">
        {company.proposal && <ForOthers proposal={company.proposal} admins={record.admins} />}
        <Suppliers company={company} record={record} onShow={show} />
        <Money company={company} record={record} />
        <People company={company} record={record} />
      </aside>
    </div>
  );
}

interface SuppliersProps {
  company: CompanyView;
  record: CompanyRecord;
  onShow(domain: string): void;
}

function Suppliers({ company, record, onShow }: SuppliersProps) {
  const domains = domainsOf(company.history ?? [], company.past);
  const now = useNow();
  /** Still time to stop a payment to an address that nobody expected. */
  const isNew = (changedAt?: Date) =>
    changedAt !== undefined && now < changedAt.getTime() + record.waitingPeriod;
  return (
    <section className="dns">
      <h2>Suppliers</h2>
      {domains.length === 0 ? (
        <p>
          No domain was paid yet, or came up in the last seven days.{" "}
          {company.roles.includes("admin")
            ? "Enter a supplier’s domain above to approve it."
            : "Enter any domain above to see where it stands."}
        </p>
      ) : (
        <ul className="rows">
          {domains.map(({ domain, state, changedAt }) => (
            <li key={domain}>
              <button className="link domain" onClick={() => onShow(domain)}>
                {domain}
              </button>
              {state === "stopped" ? (
                <span>Stopped</span>
              ) : isNew(changedAt) ? (
                <strong role="alert">New address. Check it</strong>
              ) : (
                <span>Approved</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        A domain that was approved over seven days ago and has not been paid is missing here. It
        still works: enter it above.
      </p>
    </section>
  );
}

function Money({ company, record }: { company: CompanyView; record: CompanyRecord }) {
  const { signer } = useWallet();
  const wallet = useWalletState(company.roles.length > 0 ? signer : undefined);
  const [amount, setAmount] = useState("");
  const currency = currencyOf(record.token);
  const left = record.dailyLimit - record.spent;
  const isAdmin = company.roles.includes("admin");
  const working = company.busy !== undefined;
  const [limit, setLimit] = useState("");
  return (
    <section className="dns">
      <h2>Money</h2>
      <dl className="wide">
        <div>
          <dt>In the account</dt>
          <dd>
            {money(record.balance)} {currency}
          </dd>
        </div>
        <div>
          <dt>Daily limit</dt>
          <dd>
            {money(record.dailyLimit)} {currency}, of which {money(left > 0n ? left : 0n)} is left
          </dd>
        </div>
        <div>
          <dt>Waiting period</dt>
          <dd>{duration(record.waitingPeriod)} for a new supplier or a changed address</dd>
        </div>
      </dl>
      {signer && company.roles.length > 0 && (
        <>
          <PrepareWallet signer={signer} usdc={currency === "USDC"} wallet={wallet} />
          <form
            className="inline"
            onSubmit={(event) => {
              event.preventDefault();
              void company.deposit(Number(amount)).then((done) => done && setAmount(""));
            }}
          >
            <label className="field">
              Add money from your wallet, in {currency}
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <button disabled={working || !(Number(amount) > 0)}>Add it</button>
          </form>
          {isAdmin &&
            (record.oldPayRules.length > 0 ? (
              <div className="prepare" role="alert">
                <p>An earlier daily limit is still in force beside the new one.</p>
                <button type="button" disabled={working} onClick={() => void company.removeOldLimit()}>
                  Remove the old limit
                </button>
              </div>
            ) : (
              <form
                className="inline"
                onSubmit={(event) => {
                  event.preventDefault();
                  void company.setLimit(Number(limit)).then((done) => done && setLimit(""));
                }}
              >
                <label className="field">
                  New daily limit, in {currency}
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    value={limit}
                    onChange={(event) => setLimit(event.target.value)}
                  />
                </label>
                <button disabled={working || !(Number(limit) >= 0.01)}>Change it</button>
              </form>
            ))}
          <Progress company={company} of="money" />
          {currency === "USDC" && (
            <p className="note">
              Circle gives away test USDC at <a href={USDC_FAUCET}>faucet.circle.com</a>. Have it
              sent to your wallet, then add it here. Money can only leave this account as a payment
              to an approved domain.
            </p>
          )}
        </>
      )}
      <div className="actions">
        <CopyButton text={shareable(companyUrl(record.account))} label="Copy the link to this company" />
      </div>
      {!signer && (
        <ConnectWallet primary={false} why="Admins and clerks connect their wallet. Everyone else can look around without one." />
      )}
    </section>
  );
}
