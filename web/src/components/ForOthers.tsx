import type { Proposal } from "client";
import { shareable, signUrl } from "../useRoute.ts";
import { CopyButton } from "./Share.tsx";

/** After one admin signed: how the others get to do the same. */
export function ForOthers({ proposal, admins }: { proposal: Proposal; admins: string[] }) {
  const missing = admins.filter((admin) => !proposal.signed.includes(admin)).length;
  return (
    <section className="dns" role="status">
      <h2>
        Signed by {proposal.signed.length} of {admins.length} admins
      </h2>
      <p>
        Nothing has changed yet. Send this link to {missing === 1 ? "the last admin" : "the next admin"}.
        It works for about a day.
      </p>
      <CopyButton text={shareable(signUrl(proposal.text))} label="Copy the link to sign" />
    </section>
  );
}
