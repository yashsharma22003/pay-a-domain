import type { Root } from "client";
import type { Clerk } from "../session.ts";
import { checkUrl } from "../useRoute.ts";
import { Header } from "./Header.tsx";
import { Signatures } from "./Proof.tsx";
import { Rosette } from "./Rosette.tsx";

interface Props {
  busy: string | undefined;
  error: string | undefined;
  onOpen(root: Root, clerk: Clerk): void;
}

export function Opening({ busy, error, onOpen }: Props) {
  const working = busy !== undefined;
  return (
    <div className="page opening">
      <Header>
        <a href={checkUrl()}>Check a real domain</a>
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
            <button className="primary" disabled={working} onClick={() => onOpen("demo", "test key")}>
              {working ? `${busy}…` : "Open a test company"}
            </button>
            <button disabled={working} onClick={() => onOpen("demo", "wallet")}>
              Use my Varial wallet to pay
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <p className="note">
            Takes about half a minute. Everything is on Stellar’s test network, with test money.{" "}
            <button className="link" disabled={working} onClick={() => onOpen("real", "test key")}>
              Try it with a real domain you own
            </button>
          </p>
        </div>
        <Specimen />
      </main>
    </div>
  );
}

/** What a payment looks like, before there is a company to make one. */
function Specimen() {
  return (
    <section className="cheque specimen" aria-label="Example of a payment">
      <div className="slip">
        <div className="order">
          <p className="payee">
            <span>Pay</span>
            <b>acme.com</b>
          </p>
          <p className="amount">100 TESTUSD</p>
          <p>
            The supplier adds one record to its DNS, and its DNS provider signs it. Each level
            vouches for the one below it, starting at the DNS root. The account pays only an address
            that has all six signatures.
          </p>
        </div>
        <div className="seal">
          <Rosette address="acme.com" signed={6} />
          <p>The address decides the pattern, so a new address looks different.</p>
        </div>
        <Signatures domain="acme.com" address="acme.com" signed={6}>
          Six signatures
        </Signatures>
      </div>
    </section>
  );
}
