import type { CompanyRecord } from "client";
import { currencyOf, money, short, transactionUrl, when } from "../text.ts";
import { type CompanyView, paymentsOf } from "../useCompany.ts";

/** The stubs: every payment by today's clerks, as the ledger has it. */
export function Payments({ company, record }: { company: CompanyView; record: CompanyRecord }) {
  const payments = paymentsOf(company.history ?? []);
  return (
    <section className="stubs">
      <h2>Payments</h2>
      {payments.length === 0 ? (
        <p>{company.past ? "None yet." : "None in the last seven days."}</p>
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
        {company.past
          ? "Read from the ledger. Payments older than seven days come from Horizon, Stellar’s public archive."
          : "Read from the ledger, for the last seven days. Older payments are not loaded yet."}
      </p>
    </section>
  );
}
