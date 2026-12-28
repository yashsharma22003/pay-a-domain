import { type CSSProperties, useMemo } from "react";
import { ring, STRANDS } from "../guilloche.ts";

interface Props {
  /** The address that decides the pattern. */
  address: string;
  /** How many signatures a contract has checked. The rest stay empty rings. */
  signed: number;
}

/** An address as a pattern: one strand for each signature that proves it. */
export function Rosette({ address, signed }: Props) {
  const strands = useMemo(
    () => Array.from({ length: STRANDS }, (_, i) => ring(address, i)),
    [address],
  );
  return (
    <svg className="rosette" viewBox="-101 -101 202 202" aria-hidden="true">
      {strands.map((lines, i) => (
        <g
          // A new address is a new drawing, so its strands appear again.
          key={`${address}/${i}`}
          style={{ "--strand": i } as CSSProperties}
          data-strand={i}
        >
          {i < signed ? (
            lines.map((line) => <path key={line} d={line} />)
          ) : (
            <circle className="empty" r={21 + i * 13.2} />
          )}
        </g>
      ))}
    </svg>
  );
}
