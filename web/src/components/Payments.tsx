import { REFUSALS, short, transactionUrl } from "../text.ts";
import type { Company } from "../useCompany.ts";

/** The stubs: everything the clerk tried, with the public record of it. */
export function Payments({ company }: { company: Company }) {
  const { entries, session, busy, pay } = company;
  return (
    <section className="stubs">
      <h2>Payments</h2>
      {entries.length === 0 ? (
        <p>Payments appear here, and so do the ones the account refuses.</p>
      ) : (
        <ul>
          {entries.map(({ id, payee, address, amount, payment }) => (
            <li key={id} data-refused={!payment.allowed || undefined}>
              <b>{payment.allowed ? "Paid" : "Refused"}</b>
              <p>
                {amount.toLocaleString()} {session?.currency} to{" "}
                {payee !== address && (
                  <>
                    <span className="domain">{payee}</span>,{" "}
                  </>
                )}
                <span className="address">{short(address)}</span>
              </p>
              {!payment.allowed && <p className="note">{REFUSALS[payment.reason]}</p>}
              <p className="links">
                {payment.hash && <a href={transactionUrl(payment.hash)}>Transaction</a>}
                <button
                  className="link"
                  disabled={busy !== undefined}
                  onClick={() => void pay(payee, address, amount)}
                >
                  Pay this address again
                </button>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
