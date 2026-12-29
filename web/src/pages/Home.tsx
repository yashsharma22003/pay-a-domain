import { type FormEvent, useEffect, useState } from "react";
import { deployment } from "client";
import { Header } from "../components/Header.tsx";
import { Rosette } from "../components/Rosette.tsx";
import { Signatures } from "../components/Signatures.tsx";
import { opened } from "../opened.ts";
import { type Readiness, readinessOf } from "../readiness.ts";
import { contractUrl, isAddress, short } from "../text.ts";
import { checkUrl, companyUrl, getPaidUrl, openUrl } from "../useRoute.ts";

/** Checked live on the first page. Its owner has nothing to do with this app. */
const EXAMPLE = "paypal.com";

/** A company on testnet that paid a real domain, for visitors without an account. */
const PAID = {
  account: "CBGLHZETAMZJZ77CCTUTNH2EKQKPLQRGBUJB5GZCT4JVYJLPRLKHQEJP",
  domain: "clabs-ether.online",
};

export function Home() {
  return (
    <div className="page opening">
      <Header>
        <a href={checkUrl()}>Check any domain</a>
      </Header>
      <main>
        <h1>Pay a domain, not an address</h1>
        <div className="offer">
          <p>
            Scammers email finance teams a new wallet address. This company account ignores the
            email and pays only the address that the supplier’s own domain has published. A contract
            on Stellar checks the domain’s signatures.
          </p>
          <div className="actions">
            <a className="button primary" href={openUrl}>
              Open a company account
            </a>
            <a className="button" href={getPaidUrl()}>
              Get paid at your domain
            </a>
          </div>
          <FindCompany />
        </div>
        <LiveCheck />
      </main>
    </div>
  );
}

/** For a clerk or a reviewer who was given an account's address. */
function FindCompany() {
  const [account, setAccount] = useState("");
  const [companies] = useState(opened);
  const valid = isAddress(account) && account.startsWith("C");
  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid) location.hash = companyUrl(account);
  }
  return (
    <form className="find" onSubmit={submit}>
      <label className="field">
        See a company’s suppliers and payments. You need no wallet for that.
        <input
          value={account}
          onChange={(event) => setAccount(event.target.value.trim())}
          placeholder="Address of the company account, C..."
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <button disabled={!valid}>Show it</button>
      <p className="note">
        No address at hand? <a href={companyUrl(PAID.account)}>Try to get money out of a real one</a>,
        or <a href={companyUrl(PAID.account, PAID.domain)}>see how it paid {PAID.domain}</a>.
      </p>
      {companies.length > 0 && (
        <p className="note">
          Seen on this device:{" "}
          {companies.map((company) => (
            <a key={company} className="address" href={companyUrl(company)}>
              {short(company)}
            </a>
          ))}
        </p>
      )}
    </form>
  );
}

/** A real domain, checked by a contract while the visitor reads. */
function LiveCheck() {
  const [result, setResult] = useState<Readiness>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    readinessOf(EXAMPLE).then(setResult, (error: unknown) => {
      console.error(error);
      setFailed(true);
    });
  }, []);
  const signed = result?.status === "ready" ? 6 : result?.status === "no record" ? 5 : 0;
  return (
    <section className="cheque specimen" aria-label={`A live check of ${EXAMPLE}`}>
      <div className="slip">
        <div className="order">
          <p className="payee">
            <span>Checked just now</span>
            <b>{EXAMPLE}</b>
          </p>
          <p role="status">
            {failed
              ? "Could not reach DNS or Stellar, so there is nothing to show."
              : result === undefined
                ? "A contract on Stellar is checking its live signatures…"
                : signed === 5
                  ? "Five of six signatures pass. The sixth would be a record that says where it wants to be paid, and it has not published one."
                  : signed === 6
                    ? "All six signatures pass, so it can be paid."
                    : "Its signatures did not pass this time."}
          </p>
          <p>
            Each level vouches for the one below it, starting at the DNS root. The account pays only
            an address that has all six signatures. <a href={checkUrl(EXAMPLE)}>See the details</a>
          </p>
        </div>
        <div className="seal">
          <Rosette address={EXAMPLE} signed={signed} />
          <p>One ring for each signature</p>
        </div>
        <Signatures domain={EXAMPLE} address={EXAMPLE} signed={signed}>
          {signed === 0 ? "Six signatures to check" : `${signed === 6 ? "All six" : "Five of six"} signatures, checked by `}
          {signed > 0 && (
            <a href={contractUrl(signed === 6 ? deployment.registries.real : deployment.probe)}>
              a contract on Stellar
            </a>
          )}
        </Signatures>
      </div>
    </section>
  );
}
