import type { CompanyView, Part } from "../useCompany.ts";

/** What the last action of a part does or why it failed, beside its button. */
export function Progress({ company: { busy, error, part }, of }: { company: CompanyView; of: Part }) {
  if (part !== of) return null;
  if (busy) return <p role="status">{busy}…</p>;
  return error ? <p role="alert">{error}</p> : null;
}
