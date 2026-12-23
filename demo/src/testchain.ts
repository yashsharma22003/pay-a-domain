import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { SignedStep } from "client";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Signs a test domain's records with crates/testchain. `address` may be "none". */
export function signTestChain(domain: string, address: string): SignedStep[] {
  const args = ["run", "--quiet", "-p", "testchain", "--", "sign", domain, address];
  return JSON.parse(execFileSync("cargo", args, { cwd: ROOT, encoding: "utf8" })).sets;
}
