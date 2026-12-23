import type { Root } from "client";
import type { Clerk } from "../session.ts";
import { checkUrl } from "../useRoute.ts";

interface Props {
  busy: string | undefined;
  error: string | undefined;
  onOpen(root: Root, clerk: Clerk): void;
}

export function Opening({ busy, error, onOpen }: Props) {
  const working = busy !== undefined;
  return (
    <section className="opening">
      <h1>Pay a domain, not an address</h1>
      <p>
        Scammers email finance teams a new wallet address. This company account does not care what an
        email says. It pays only the address that the supplier’s own domain has published, and it
        checks the domain’s signatures on Stellar.
      </p>
      <div className="actions">
        <button className="primary" disabled={working} onClick={() => onOpen("demo", "test key")}>
          {working ? `${busy}…` : "Open a test company"}
        </button>
        <button disabled={working} onClick={() => onOpen("demo", "wallet")}>
          Use my Varial wallet to pay
        </button>
      </div>
      <p>
        Or <a href={checkUrl()}>see whether a real company could be paid this way</a>. That needs no
        wallet.
      </p>
      <p className="note">
        Takes about half a minute. Everything is on Stellar’s test network, with test money.{" "}
        <button className="link" disabled={working} onClick={() => onOpen("real", "test key")}>
          Try it with a real domain you own
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
