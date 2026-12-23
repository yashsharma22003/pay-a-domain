import { StrKey } from "@stellar/stellar-sdk";
import { useState } from "react";
import type { Readiness } from "../readiness.ts";

/** What the owner of a domain has to do, with the exact record to copy. */
export function RecordToAdd({ domain, result }: { domain: string; result?: Readiness }) {
  const [address, setAddress] = useState("");
  const [copied, setCopied] = useState(false);
  const valid = StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address);
  const value = `v=sp1; net=testnet; addr=${valid ? address : "G..."}`;

  if (result?.status === "unsupported" && result.by === "ending") {
    return (
      <section className="dns">
        <h2>What would help</h2>
        <p>
          Nothing its owner can set. Domains under .com, .net, .in and .online work, and so do some
          country endings.
        </p>
      </section>
    );
  }
  const ready = result?.status === "ready";
  return (
    <section className="dns">
      <h2>{ready ? `To change where ${domain} is paid` : `To get ${domain} paid`}</h2>
      {result?.status === "unsigned" && <p>First, turn on DNSSEC at the DNS provider.</p>}
      <p>{ready ? "Its owner edits this DNS record:" : "Its owner adds this DNS record:"}</p>
      <dl>
        <div>
          <dt>Type</dt>
          <dd>TXT</dd>
        </div>
        <div>
          <dt>Name</dt>
          <dd>_stellar-pay</dd>
        </div>
        <div className="record">
          <dt>Text</dt>
          <dd>
            <code>{value}</code>
          </dd>
        </div>
      </dl>
      <label className="field">
        Stellar address to be paid at
        <input
          value={address}
          onChange={(event) => {
            setAddress(event.target.value.trim());
            setCopied(false);
          }}
          placeholder="G... or C..."
          spellCheck={false}
          autoCapitalize="characters"
          autoComplete="off"
          aria-invalid={address !== "" && !valid}
        />
        {address !== "" && !valid && <span>This is not a complete Stellar address.</span>}
      </label>
      <div className="actions">
        <button
          type="button"
          disabled={!valid}
          onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}
        >
          {copied ? "Copied" : "Copy the text"}
        </button>
      </div>
      <p className="note">
        This version runs on Stellar’s test network, so use a testnet address. The text{" "}
        <code>addr=none</code> stops all payments.
      </p>
    </section>
  );
}
