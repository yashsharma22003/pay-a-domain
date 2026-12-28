import { type CSSProperties, Fragment, type ReactNode, useMemo } from "react";
import { signature } from "../guilloche.ts";

/** The six signed record sets, from the DNS root to the payment record. */
export function Signatures({
  domain,
  address,
  signed,
  children,
}: {
  domain: string;
  /** The address that decides the pattern, as on the rosette. */
  address: string;
  /** How many of them a contract has checked. */
  signed: number;
  children: ReactNode;
}) {
  const strokes = useMemo(
    () => Array.from({ length: 6 }, (_, i) => signature(address, i)),
    [address],
  );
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
    <section className="signatures">
      <h2>{children}</h2>
      <ol>
        {steps.map(([signer, what], i) => (
          <li key={signer! + what} data-signed={i < signed || undefined}>
            <svg
              key={address}
              viewBox="0 0 200 40"
              preserveAspectRatio="none"
              aria-hidden="true"
              data-strand={i}
              style={{ "--strand": i } as CSSProperties}
            >
              {i < signed && strokes[i]!.map((stroke) => <path key={stroke} d={stroke} />)}
            </svg>
            <b>{breakable(signer!)}</b> {breakable(what!)}
            {i >= signed && <span className="hidden">, not checked</span>}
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
