import { type FormEvent, useEffect, useState } from "react";
import { type CompanyRecord, deployment } from "client";
import { ROOT } from "../dns.ts";
import { cleaned, contractUrl, currencyOf, duration, isAddress, isDomain, money, short, units } from "../text.ts";
import { type CompanyView, domainsOf, paymentsOf } from "../useCompany.ts";
import { useNow } from "../useNow.ts";
import { ConnectWallet } from "./Header.tsx";
import { Payee } from "./Payee.tsx";
import { Rosette } from "./Rosette.tsx";
import { Signatures } from "./Signatures.tsx";
import { Stamp } from "./Stamp.tsx";
import { SupplierStatus } from "./SupplierStatus.tsx";

interface Props {
  company: CompanyView;
  record: CompanyRecord;
  payee: string;
  onPayee(payee: string): void;
}

/** A ledger closes about every five seconds, so its clock is a little behind. */
const LEDGER_LAG_MS = 6_000;
const DAY_MS = 86_400_000;
const TRIAL_AMOUNT = "10";

export function PaymentSlip({ company, record, payee: typed, onPayee }: Props) {
  const payee = isAddress(typed) ? typed : cleaned(typed);
  const { supplier, busy, attempt, roles, history = [] } = company;
  const error = company.part === "slip" ? company.error : undefined;
  const now = useNow();
  const working = busy !== undefined;
  const isClerk = roles.includes("clerk");
  const isAdmin = roles.includes("admin");
  const [typedAmount, setAmount] = useState<string>();
  // A clerk pays a bill. Everyone else only tries the account out.
  const amount = typedAmount ?? (isClerk ? "" : TRIAL_AMOUNT);
  const currency = currencyOf(record.token);
  const current = supplier?.domain === payee ? supplier : undefined;
  const state = typeof current?.onStellar === "object" ? current.onStellar : undefined;
  const address = isAddress(payee) ? payee : state?.address;
  const value = Number(amount);

  useEffect(() => {
    company.forget();
    if (!isDomain(payee)) return company.clear();
    const typing = setTimeout(() => void company.select(payee), 400);
    return () => clearTimeout(typing);
  }, [payee]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (address === undefined) return;
    void (isClerk ? company.pay(address, value) : company.ask(address, value));
  }

  const published = current?.lookup.status === "published" ? current.lookup.address : undefined;
  const proven = published !== undefined && published === state?.address;
  const waiting = state && state.payableFrom.getTime() + LEDGER_LAG_MS - now > 0;
  // The account checks all of this itself. Here it only saves the clerk a try.
  const payable = isAddress(payee) || (state !== undefined && current!.linked && !waiting);
  // Trying is also for addresses that still have to wait, to see the refusal.
  const triable = !isClerk && address !== undefined && record.clerks.length > 0;
  const approved = domainsOf(history, company.past)
    .filter(({ state }) => state === "approved")
    .map(({ domain }) => domain);
  const same = paymentsOf(history).find(
    (event) =>
      event.type === "paid" &&
      event.domain === payee &&
      event.amount === units(value) &&
      now - event.time.getTime() < DAY_MS,
  );
  return (
    <form className="slip" onSubmit={submit}>
      <div className="order">
        <Payee label="Pay" value={typed} onChange={(text) => onPayee(text.trim())} />
        {(isClerk || triable) && (
          <label className="amount">
            <span className="hidden">Amount</span>
            <input
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              placeholder="0"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            {currency}
          </label>
        )}

        <div className="decision">
          {attempt && attempt.address === address && <Stamp attempt={attempt} />}
          {isAddress(payee) ? (
            !attempt && (
              <p>
                This is a bare address, not a domain. The account checks every payment itself, so
                you can try to pay it.
              </p>
            )
          ) : payee === "" && !isClerk && !isAdmin ? (
            <Trial record={record} domain={approved[0]} onPayee={onPayee} />
          ) : current ? (
            <SupplierStatus
              supplier={current}
              approved={approved}
              company={company}
              waiting={waiting ? state.payableFrom.getTime() + LEDGER_LAG_MS - now : 0}
            />
          ) : (
            <p>{working ? `${busy}…` : "Enter the domain of a supplier."}</p>
          )}
          {isClerk && payable && same && !attempt && (
            <p className="caution">
              {payee} already got {money(same.type === "paid" ? same.amount : 0n)} {currency}{" "}
              {duration(now - same.time.getTime())} ago. Is this a second bill?
            </p>
          )}
          {isClerk && payable && (
            <button className="primary" disabled={working || !(value > 0)}>
              {working ? `${busy}…` : value > 0 ? `Pay ${value.toLocaleString("en")} ${currency}` : "Enter an amount"}
            </button>
          )}
          {triable && (
            <>
              <button className="primary" disabled={working || !(value > 0)}>
                {working ? `${busy}…` : "Would the account pay this?"}
              </button>
              <p className="note">
                The account on Stellar answers as if one of its clerks had asked. Nothing is sent.
              </p>
            </>
          )}
          {!isClerk && payable && !isAdmin && (
            <ConnectWallet primary={false} why="Only the company’s clerks can pay. If you are one, connect your wallet." />
          )}
          {!isClerk && payable && isAdmin && (
            <p>You are an admin of this account. Its clerks make the payments.</p>
          )}
          {error && !(company.unread && current) && <p role="alert">{error}</p>}
          {error && isDomain(payee) && !current && (
            <button type="button" disabled={working} onClick={() => company.select(payee)}>
              Try again
            </button>
          )}
        </div>
      </div>
      <div className="seal">
        <Rosette address={published ?? ""} signed={proven ? 6 : 0} />
        <p>
          {isAddress(payee) ? (
            "No signatures. Anyone can send you an address."
          ) : published ? (
            <span className="address">{short(published)}</span>
          ) : (
            "No address yet"
          )}
        </p>
      </div>
      {current && "steps" in current.lookup && (
        <Signatures domain={current.domain} address={published ?? current.domain} signed={proven ? 6 : 0}>
          {proven ? (
            <>
              Six signatures, checked by{" "}
              <a href={contractUrl(deployment.registries[ROOT])}>a contract on Stellar</a>
            </>
          ) : (
            "Six signatures to check"
          )}
        </Signatures>
      )}
    </form>
  );
}


interface TrialProps {
  record: CompanyRecord;
  /** A domain the company approved, if there is one. */
  domain: string | undefined;
  onPayee(payee: string): void;
}

/** What a visitor can type to see the account decide. */
function Trial({ record, domain, onPayee }: TrialProps) {
  const clerk = record.clerks[0]?.address;
  return (
    <>
      <p>
        Try to get money out of this account. Enter any Stellar address, such as your own, or a
        domain. The account answers, and you need no wallet.
      </p>
      <div className="actions">
        {clerk && (
          <button type="button" onClick={() => onPayee(clerk)}>
            Its own clerk’s wallet
          </button>
        )}
        {domain && (
          <button type="button" onClick={() => onPayee(domain)}>
            {domain}
          </button>
        )}
      </div>
    </>
  );
}
