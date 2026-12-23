import { transactionUrl } from "../text.ts";

/** The six signed record sets, from the DNS root to the payment record. */
export function Proof({ domain, transaction }: { domain: string; transaction?: string }) {
  const tld = domain.slice(domain.indexOf("."));
  const steps = [
    ["DNS root", "its keys"],
    ["DNS root", `vouches for ${tld}`],
    [tld, "its keys"],
    [tld, `vouches for ${domain}`],
    [domain, "its keys"],
    [domain, "its Stellar address"],
  ];
  return (
    <section className="proof" data-checked={transaction !== undefined || undefined}>
      <h2>
        {transaction === undefined ? (
          "Six signatures to check"
        ) : (
          <>
            Six signatures, checked by a contract{" "}
            <a href={transactionUrl(transaction)}>on Stellar</a>
          </>
        )}
      </h2>
      <ol>
        {steps.map(([signer, what]) => (
          <li key={signer! + what}>
            <b>{signer}</b> {what}
          </li>
        ))}
      </ol>
    </section>
  );
}
