import type { CompanyRecord } from "client";
import { currencyOf, money, short, transactionUrl, when } from "../text.ts";
import { type CompanyView, paymentsOf } from "../useCompany.ts";

/** The stubs: every payment of the last week, as the ledger has it. */
export function Payments({ company, record }: { company: CompanyView; record: CompanyRecord }) {
  const payments = paymentsOf(company.history ?? []);
  return (
    <section className="stubs">
      <h2>Payments</h2>
      {payments.length === 0 ? (
        <p>None in the last seven days.</p>
      ) : (
        <ul>
          {payments.map((event) => (
            <li key={event.id}>
              <b>
                {event.type === "paid" && money(event.amount)} {currencyOf(record.token)}
              </b>
              <p>
                <span className="domain">{event.domain}</span>{" "}
                <span className="address">{event.type === "paid" && short(event.address)}</span>
              </p>
              <p className="links">
                <a href={transactionUrl(event.hash)}>{when(event.time)}</a>
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        Read from the ledger. Public nodes list the last seven days, and older payments stay on
        Stellar’s explorers.
      </p>
    </section>
  );
}
