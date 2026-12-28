import type { ReactNode } from "react";
import { duration, lookalikeOf, short, when } from "../text.ts";
import type { CompanyView, Supplier } from "../useCompany.ts";
import { checkUrl, companyUrl, shareable } from "../useRoute.ts";
import { useWallet } from "../wallet.tsx";
import { ConnectWallet } from "./Header.tsx";
import { Rosette } from "./Rosette.tsx";
import { CopyButton } from "./Share.tsx";

interface Props {
  supplier: Supplier;
  /** Domains the company approved, to compare names with. */
  approved: string[];
  company: CompanyView;
  /** Milliseconds until the address can be paid. */
  waiting: number;
}

/** Says where a domain stands, and offers the next step to whoever may take it. */
export function SupplierStatus({ supplier, approved, company, waiting }: Props) {
  const { domain, lookup, onStellar, linked, before } = supplier;
  const { signer } = useWallet();
  const isAdmin = company.roles.includes("admin");
  const working = company.busy !== undefined;
  const step = (label: string, action: () => void, className = "primary") => (
    <button type="button" className={className} disabled={working} onClick={action}>
      {working ? `${company.busy}…` : label}
    </button>
  );
  /** A step for the admin, or a way to ask one for it. */
  const admin = (button: ReactNode, request: string) =>
    isAdmin ? (
      button
    ) : (
      <>
        <CopyButton
          text={`${request} ${shareable(companyUrl(company.account, domain))}`}
          label="Copy a request for the admin"
        />
        {!signer && <ConnectWallet primary={false} why="If you are the admin, connect your wallet." />}
      </>
    );
  const twin = lookalikeOf(domain, approved);

  if (onStellar === "DomainNotApproved") {
    const missing =
      lookup.status === "unsigned" || lookup.status === "no record" ? (
        <p>
          {lookup.status === "unsigned"
            ? `${domain} does not sign its DNS with DNSSEC, or not in a way Stellar can check, so it cannot be paid yet.`
            : `${domain} has not published a Stellar address in its DNS, so it cannot be paid yet.`}{" "}
          <a href={checkUrl(domain)}>See what it needs</a>
        </p>
      ) : null;
    return (
      <>
        <p>
          {twin ? (
            <strong>
              This is not {twin}. It is a different domain with a very similar name.
            </strong>
          ) : (
            "The company has not approved this domain. An admin does that once per supplier. If it was approved before and then stopped, the waiting period starts over."
          )}
        </p>
        {missing}
        {admin(
          twin
            ? step("Approve it anyway", () => company.approve(domain), "")
            : step(`Approve ${domain}`, () => company.approve(domain)),
          `Please approve ${domain} as a supplier:`,
        )}
      </>
    );
  }

  // Approving a lookalike does not make it the supplier, so the warning stays.
  const warning = twin && (
    <p>
      <strong>Be careful: {twin} is a different domain with a very similar name.</strong>
    </p>
  );
  const stop = (className: string) =>
    isAdmin && step(`Stop paying ${domain}`, () => company.stop(domain), className);

  if (lookup.status === "unsigned" || lookup.status === "no record") {
    return (
      <>
        {warning}
        <p>
          The company approved {domain}, but its DNS{" "}
          {lookup.status === "unsigned" ? "is not signed in a way Stellar can check" : "has no Stellar address"}
          . <a href={checkUrl(domain)}>See what it needs</a>
        </p>
        {typeof onStellar === "object" && (
          <p>An earlier proof of {short(onStellar.address)} stays valid until {when(onStellar.expiresAt)}.</p>
        )}
        {stop("")}
      </>
    );
  }

  const published = lookup.status === "published" ? lookup.address : undefined;
  const proven = typeof onStellar === "object" ? onStellar.address : undefined;
  if (published !== proven || (published !== undefined && !linked)) {
    return (
      <>
        {warning}
        <p>
          {published === undefined
            ? `${domain} asks not to be paid for now.`
            : published !== proven
              ? `${domain} publishes ${short(published)}. The proof is not on Stellar yet.`
              : `${domain} has proven ${short(published)}. The account has not been told yet.`}
        </p>
        {signer ? (
          step("Check it on Stellar", () => company.update(domain))
        ) : (
          <ConnectWallet why="Any wallet can submit the proof. It gives no other rights." />
        )}
        {stop("")}
      </>
    );
  }
  if (typeof onStellar !== "object") {
    return (
      <>
        {warning}
        <p>{domain} has stopped all payments. It has to publish a new address first.</p>
        {stop("")}
      </>
    );
  }

  const { address, expiresAt } = onStellar;
  if (before !== undefined) {
    return (
      <>
        {warning}
        <section className="change" role={waiting > 0 ? "alert" : undefined}>
          <h2>{domain} changed its address</h2>
          <dl>
            <div>
              <dt>Old</dt>
              <dd>
                <Rosette address={before} signed={6} />
                <span className="address">{short(before)}</span>
              </dd>
            </div>
            <div>
              <dt>New</dt>
              <dd>
                <Rosette address={address} signed={6} />
                <span className="address">{short(address)}</span>
              </dd>
            </div>
          </dl>
          <p>
            {waiting > 0
              ? `The account can pay the new address in ${duration(waiting)}. Until then, call the supplier on a number you already had. If they did not change it, stop paying this domain.`
              : "The waiting period is over, so the account will pay the new address."}
          </p>
          {admin(
            stop(waiting > 0 ? "primary" : ""),
            `${domain} changed its address. Please check with them, or stop it here:`,
          )}
        </section>
      </>
    );
  }
  return (
    <>
      {warning}
      <p>
        The domain’s own signatures prove this address: <span className="address">{short(address)}</span>
        <br />
        {waiting > 0
          ? `It is new, so the account waits another ${duration(waiting)} before paying it.`
          : "The account will pay it."}{" "}
        The proof is valid until {when(expiresAt)}.
      </p>
      <div className="actions">
        {signer && step("Renew the proof", () => company.renew(domain), "")}
        {stop("")}
      </div>
    </>
  );
}
