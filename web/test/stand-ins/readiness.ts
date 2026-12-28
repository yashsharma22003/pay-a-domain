/** In place of src/readiness.ts, which asks about real domains only. */
import { lookUp } from "./dns.ts";

export async function readinessOf(domain: string) {
  const lookup = await lookUp(domain);
  if (lookup.status === "published") return { status: "ready", address: lookup.address };
  return lookup.status === "stopped" ? { status: "ready", address: "none" } : { status: lookup.status };
}
