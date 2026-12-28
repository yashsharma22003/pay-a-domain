import { type FormEvent, useEffect, useState } from "react";
import { isTestDomain } from "../chains.ts";
import type { Session } from "../session.ts";
import { duration, isAddress, isDomain, lookalikeOf, short } from "../text.ts";
import type { Company, Supplier } from "../useCompany.ts";
import { useNow } from "../useNow.ts";
import { checkUrl } from "../useRoute.ts";
import { Payee } from "./Payee.tsx";
import { Proof } from "./Proof.tsx";
import { Rosette } from "./Rosette.tsx";
import { Stamp } from "./Stamp.tsx";

interface Props {
  company: Company;
  session: Session;
  payee: string;
  onPayee(payee: string): void;
}

/** A ledger closes about every five seconds, so its clock is a little behind. */
const LEDGER_LAG_MS = 6_000;

export function PaymentSlip({ company, session, payee, onPayee }: Props) {
  const { supplier, busy, error, entries, proofs } = company;
  const [amount, setAmount] = useState("100");
  /** The payment whose result is on the slip. */
  const [shown, setShown] = useState<string>();
  const working = busy !== undefined;
  const current = supplier?.domain === payee ? supplier : undefined;
  const address = isAddress(payee) ? payee : addressOf(current);
  const value = Number(amount);

  useEffect(() => {
    setShown(undefined);
    if (!isDomain(payee)) return company.clear();
    const typing = setTimeout(() => void company.select(payee), 400);
    return () => clearTimeout(typing);
  }, [payee]);
  // A change at the supplier makes the last answer old news.
  useEffect(() => setShown(undefined), [supplier]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (address === undefined) return;
    setShown(undefined);
    setShown(await company.pay(payee, address, value));
  }

  const published = current?.lookup.status === "published" ? current.lookup.address : undefined;
  const proven = current !== undefined && isProven(current, proofs[current.domain]);
  const entry = entries.find(({ id }) => id === shown);
  return (
    <form className="slip" onSubmit={submit}>
      <div className="order">
        <Payee label="Pay" value={payee} onChange={(typed) => onPayee(typed.trim())} />
        <label className="amount">
          <span className="hidden">Amount</span>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
          {session.currency}
        </label>

        <div className="decision">
          {entry && <Stamp entry={entry} />}
          {isAddress(payee) ? (
            <p>
              This is a bare address, not a domain. You can try to pay it. The account checks every
              payment, whatever this page allows.
            </p>
          ) : current ? (
            <Status supplier={current} session={session} company={company} />
          ) : (
            <p>{working ? `${busy}…` : "Enter the domain of the supplier you want to pay."}</p>
          )}
          {address !== undefined && (
            <button className="primary" disabled={working || !(value > 0)}>
              {working ? `${busy}…` : `Pay ${value.toLocaleString()} ${session.currency}`}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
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
        <Proof
          domain={current.domain}
          address={published ?? current.domain}
          root={session.root}
          proven={proven}
          transaction={proofs[current.domain]}
        />
      )}
    </form>
  );
}

const addressOf = (supplier: Supplier | undefined) =>
  typeof supplier?.onStellar === "object" ? supplier.onStellar.address : undefined;

/** Whether a contract has checked what the domain publishes now. */
function isProven({ lookup, onStellar }: Supplier, transaction: string | undefined): boolean {
  if (!("steps" in lookup)) return false;
  // The account does not say anything about a domain it does not pay, but a
  // proof made here went through.
  if (typeof onStellar !== "object") return transaction !== undefined;
  return lookup.status === "published" && lookup.address === onStellar.address;
}

/** Says where the domain stands, and offers the next step if there is one. */
function Status({
  supplier: { domain, lookup, onStellar },
  session,
  company,
}: {
  supplier: Supplier;
  session: Session;
  company: Company;
}) {
  const now = useNow();
  const working = company.busy !== undefined;
  const step = (label: string, action: () => void, className = "primary") => (
    <button type="button" className={className} disabled={working} onClick={action}>
      {working ? `${company.busy}…` : label}
    </button>
  );

  if (lookup.status === "unsigned") {
    return (
      <p>
        {domain} does not sign its DNS records with DNSSEC, or not in a way Stellar can check, so
        nobody can prove its address. <a href={checkUrl(domain)}>See what it needs</a>
      </p>
    );
  }
  if (lookup.status === "no record") {
    return (
      <p>
        {domain} has not published a Stellar address in its DNS.{" "}
        {!isTestDomain(domain) && <a href={checkUrl(domain)}>See what it needs</a>}
      </p>
    );
  }
  if (session.root === "demo" && !isTestDomain(domain)) {
    return (
      <p>
        {domain} has published an address. This test company accepts only test domains. To pay a
        real one, start over with a real domain.
      </p>
    );
  }
  const twin = lookalikeOf(domain, session.root === "demo" ? [session.supplier] : []);
  const known = company.known[domain];
  if (onStellar === "DomainNotApproved") {
    return (
      <>
        <p>
          {twin ? (
            <strong>
              This is not {twin}. It is a different domain with a very similar name.
            </strong>
          ) : known ? (
            "Your company stopped paying this domain. If an admin approves it again, the waiting period starts over."
          ) : (
            "The company has not approved this domain yet. An admin does that once per supplier."
          )}
        </p>
        {twin
          ? step("Approve it anyway", () => company.approve(domain), "")
          : step(`Approve ${domain}`, () => company.approve(domain))}
      </>
    );
  }
  // Approving a lookalike does not make it the supplier, so the warning stays.
  const warning = twin && (
    <p>
      <strong>Warning: this is not {twin}. Your company approved this lookalike.</strong>
    </p>
  );
  const published = lookup.status === "published" ? lookup.address : undefined;
  const proven = typeof onStellar === "object" ? onStellar.address : undefined;
  if (published !== proven) {
    return (
      <>
        {warning}
        <p>
          {published === undefined
            ? `${domain} asks not to be paid for now.`
            : `${domain} publishes ${short(published)}. Stellar has not checked that yet.`}
        </p>
        {step("Check it on Stellar", () => company.update(domain))}
      </>
    );
  }
  if (typeof onStellar !== "object") {
    return (
      <>
        {warning}
        <p>{domain} has stopped all payments. It has to publish a new address first.</p>
      </>
    );
  }
  const waiting = onStellar.payableFrom.getTime() + LEDGER_LAG_MS - now;
  if (known?.before !== undefined && known.address === onStellar.address) {
    return (
      <>
        {warning}
        <section className="change" role={waiting > 0 ? "alert" : undefined}>
          <h2>{domain} changed its address</h2>
          <dl>
            <div>
              <dt>Old</dt>
              <dd>
                <Rosette address={known.before} signed={6} />
                <span className="address">{short(known.before)}</span>
              </dd>
            </div>
            <div>
              <dt>New</dt>
              <dd>
                <Rosette address={onStellar.address} signed={6} />
                <span className="address">{short(onStellar.address)}</span>
              </dd>
            </div>
          </dl>
          <p>
            {waiting > 0
              ? `The account can pay the new address in ${duration(waiting)}. Until then, call the supplier on a number you already had. If they did not change it, stop paying this domain.`
              : "The waiting period is over, so the account will pay the new address."}
          </p>
          {step("Stop paying this domain", () => company.stop(domain), waiting > 0 ? "primary" : "")}
        </section>
      </>
    );
  }
  return (
    <>
      {warning}
      <p>
        The domain’s own signatures prove this address:{" "}
        <span className="address">{short(onStellar.address)}</span>
        <br />
        {waiting > 0
          ? `It is new, so the account waits another ${duration(waiting)} before paying it.`
          : "The account will pay it."}
      </p>
    </>
  );
}
