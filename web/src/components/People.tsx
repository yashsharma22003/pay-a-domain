import { useState } from "react";
import type { CompanyRecord } from "client";
import { isAddress } from "../text.ts";
import type { CompanyView } from "../useCompany.ts";
import { useWallet } from "../wallet.tsx";
import { Progress } from "./Progress.tsx";

/** Who may do what. The admin can let clerks in and take them out. */
export function People({ company, record }: { company: CompanyView; record: CompanyRecord }) {
  const { signer } = useWallet();
  const [clerk, setClerk] = useState("");
  const isAdmin = company.roles.includes("admin");
  const working = company.busy !== undefined;
  const known = record.clerks.some(({ address }) => address === clerk);
  const you = (address: string) => address === signer?.address && <b> (you)</b>;
  return (
    <section className="dns">
      <h2>People</h2>
      <ul className="rows people">
        {record.admins.map((address) => (
          <li key={address}>
            <span className="long">
              {address}
              {you(address)}
            </span>
            <span>Admin</span>
          </li>
        ))}
        {record.clerks.map(({ id, address }) => (
          <li key={id}>
            <span className="long">
              {address}
              {you(address)}
            </span>
            <span>
              Clerk{" "}
              {isAdmin && record.clerks.length > 1 && (
                <button className="link" disabled={working} onClick={() => company.removeClerk(id)}>
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {record.admins.length > 1 && (
        <p className="note">
          Admin actions on this account need the signatures of all its admins. This page can collect
          only one, so use Stellar’s command line for them.
        </p>
      )}
      {isAdmin && (
        <form
          className="inline"
          onSubmit={(event) => {
            event.preventDefault();
            void company.addClerk(clerk).then((done) => done && setClerk(""));
          }}
        >
          <label className="field">
            Add a clerk
            <input
              value={clerk}
              onChange={(event) => setClerk(event.target.value.trim())}
              placeholder="G..."
              spellCheck={false}
              autoComplete="off"
            />
            {clerk !== "" && !isAddress(clerk) && <span>This is not a complete Stellar address.</span>}
            {known && <span>This wallet is a clerk already.</span>}
          </label>
          <button disabled={working || !isAddress(clerk) || known}>Add</button>
        </form>
      )}
      <Progress company={company} of="people" />
    </section>
  );
}
