import { REFUSALS, transactionUrl } from "../text.ts";
import type { Attempt } from "../useCompany.ts";

/** The account's answer to the last payment, stamped on the slip. */
export function Stamp({ attempt: { payment } }: { attempt: Attempt }) {
  const tried = payment.hash === undefined;
  return (
    <div className="answer" role="status" data-refused={!payment.allowed || undefined}>
      <strong className="stamp">{payment.allowed ? (tried ? "Allowed" : "Paid") : "Refused"}</strong>
      <p>
        {payment.allowed
          ? tried
            ? "The account would pay this address."
            : "The account checked the address and sent the money."
          : REFUSALS[payment.reason]}{" "}
        {payment.hash ? (
          <a href={transactionUrl(payment.hash)}>See it on Stellar</a>
        ) : (
          "The account said so in a preview, so nothing was sent."
        )}
      </p>
    </div>
  );
}
