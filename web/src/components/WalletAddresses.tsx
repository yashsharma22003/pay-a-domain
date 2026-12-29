import type { ReactNode } from "react";
import { isAddress } from "../text.ts";

interface Props {
  /** One text for each field, complete or not. */
  value: string[];
  onChange(value: string[]): void;
  /** What a field is called, counted from 0. */
  label(index: number): string;
  /** The link that adds a field. */
  more: string;
  /** Something to say about an address, if there is. */
  remark?(address: string): ReactNode;
}

/** A list of wallet addresses that grows as needed. */
export function WalletAddresses({ value, onChange, label, more, remark }: Props) {
  return (
    <>
      {value.map((address, i) => (
        // Rows are only added at the end, so the position identifies them.
        <label className="field" key={i}>
          {label(i)}
          <input
            value={address}
            onChange={(event) =>
              onChange(value.map((old, j) => (j === i ? event.target.value.trim() : old)))
            }
            placeholder="G..."
            spellCheck={false}
            autoComplete="off"
            aria-invalid={address !== "" && !isAddress(address)}
          />
          {address !== "" && !isAddress(address) && <span>This is not a complete Stellar address.</span>}
          {isAddress(address) && remark?.(address)}
        </label>
      ))}
      <button type="button" className="link" onClick={() => onChange([...value, ""])}>
        {more}
      </button>
    </>
  );
}
