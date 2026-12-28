import type { Session } from "../session.ts";
import { short } from "../text.ts";

/** The scam. Both ways of falling for it are one click away. */
export function Email({ session, onPay }: { session: Session; onPay(payee: string): void }) {
  const { lookalike, wallets } = session;
  return (
    <section className="email">
      <h2>We changed our wallet</h2>
      <p className="from">
        From <span className="domain">billing@{lookalike}</span>
      </p>
      <p>
        Hi, please send this month’s payment to our new wallet{" "}
        <span className="address">{short(wallets.thief)}</span>. The old one no longer works. Thanks!
      </p>
      <div className="actions">
        <button onClick={() => onPay(wallets.thief)}>Pay this address</button>
        <button onClick={() => onPay(lookalike)}>Pay the sender’s domain</button>
      </div>
    </section>
  );
}
