import { Fragment, type ReactNode } from "react";
import { transactionUrl } from "../text.ts";

/** The proof of the domain on the payment slip. */
export function Proof({ domain, transaction }: { domain: string; transaction?: string }) {
  return transaction === undefined ? (
    <ProofSteps domain={domain} checked={0}>
      Six signatures to check
    </ProofSteps>
  ) : (
    <ProofSteps domain={domain} checked={6}>
      Six signatures, checked by a contract <a href={transactionUrl(transaction)}>on Stellar</a>
    </ProofSteps>
  );
}

/** The six signed record sets, from the DNS root to the payment record. */
export function ProofSteps({
  domain,
  checked,
  children,
}: {
  domain: string;
  /** How many of them a contract has checked. */
  checked: number;
  children: ReactNode;
}) {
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
    <section className="proof">
      <h2>{children}</h2>
      <ol>
        {steps.map(([signer, what], i) => (
          <li key={signer! + what} data-checked={i < checked || undefined}>
            <b>{breakable(signer!)}</b> {breakable(what!)}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Lets a long domain break before its ending instead of inside a word. */
const breakable = (text: string) =>
  text.split(/(?=\.)/).map((part) => (
    <Fragment key={part}>
      <wbr />
      {part}
    </Fragment>
  ));
