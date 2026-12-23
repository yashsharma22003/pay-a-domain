import { short } from "../text.ts";
import type { Company } from "../useCompany.ts";

/** The supplier's side: its DNS, which only the supplier can change. */
export function DnsRecord({ company }: { company: Company }) {
  const { session, busy } = company;
  if (session?.root === "real") {
    return <OwnDomain address={session.wallets.current} />;
  }
  const domain = session?.supplier ?? "acme.com";
  const published = session?.test[domain];
  const working = busy !== undefined;
  const change = (address: string) => () => void company.publish(domain, address);
  return (
    <section className="dns">
      <h2>{domain} DNS</h2>
      <dl>
        <Row type="A" value="203.0.113.10" />
        <Row type="MX" value={`mail.${domain}`} />
        <div className="record">
          <dt>TXT</dt>
          <dd>
            _stellar-pay
            <strong key={published}>
              {published === undefined ? "GB7X…Q2LM" : published === "none" ? "none" : short(published)}
            </strong>
          </dd>
        </div>
      </dl>
      {session ? (
        <>
          <p>Play the supplier. Only someone who controls the domain can change this record.</p>
          <div className="actions">
            {published === session.wallets.next ? (
              <button disabled={working} onClick={change(session.wallets.current)}>
                Move back to the old wallet
              </button>
            ) : (
              <button disabled={working} onClick={change(session.wallets.next)}>
                Move to a new wallet
              </button>
            )}
            {published !== "none" && (
              <button disabled={working} onClick={change("none")}>
                Stop all payments
              </button>
            )}
          </div>
          <p className="note">
            This test domain is signed in your browser with public test keys, so it proves nothing
            about real domains.
          </p>
        </>
      ) : (
        <p>
          The supplier adds one record to its DNS. The DNS provider signs it, and that signature is
          what the account checks.
        </p>
      )}
    </section>
  );
}

function Row({ type, value }: { type: string; value: string }) {
  return (
    <div>
      <dt>{type}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function OwnDomain({ address }: { address: string }) {
  return (
    <section className="dns">
      <h2>Your domain’s DNS</h2>
      <dl>
        <div className="record">
          <dt>TXT</dt>
          <dd>
            _stellar-pay
            <code>{`v=sp1; net=testnet; addr=${address}`}</code>
          </dd>
        </div>
      </dl>
      <p>
        Turn on DNSSEC at your DNS provider and add this record. The address is a test wallet made
        for you. Any funded testnet address works too.
      </p>
      <p className="note">
        Works for domains directly below .com, .net, .in or .online. Some other endings, such as .org
        and .io, sign with keys that are too short.
      </p>
    </section>
  );
}
