import { REFUSALS, transactionUrl } from "../text.ts";
import type { Entry } from "../useCompany.ts";

/** The account's answer to the last payment, stamped on the slip. */
export function Stamp({ entry: { payment } }: { entry: Entry }) {
  return (
    <div className="answer" role="status" data-refused={!payment.allowed || undefined}>
      <strong className="stamp">{payment.allowed ? "Paid" : "Refused"}</strong>
      <p>
        {payment.allowed
          ? "The account checked the address and sent the money."
          : REFUSALS[payment.reason]}{" "}
        {payment.hash ? (
          <a href={transactionUrl(payment.hash)}>See it on Stellar</a>
        ) : (
          "It was stopped before it was sent."
        )}
      </p>
    </div>
  );
}
