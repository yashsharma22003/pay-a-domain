import type { CSSProperties } from "react";
import { isAddress } from "../text.ts";

interface Props {
  label: string;
  value: string;
  onChange(value: string): void;
}

/**
 * Who gets the money, in letters of one width: `acrne` then takes one place
 * more than `acme`, and the difference shows.
 */
export function Payee({ label, value, onChange }: Props) {
  return (
    <label className="payee">
      <span>{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="supplier.com"
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        inputMode="url"
        data-address={isAddress(value) || undefined}
        // Long names get smaller letters, so that every one of them shows.
        style={{ "--letters": Math.max(value.length, 14) } as CSSProperties}
      />
    </label>
  );
}
