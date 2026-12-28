/**
 * Company accounts seen in this browser, so that their pages are easy to find
 * again. Only addresses: everything about them is read from the ledger.
 */
const KEY = "pay-a-domain/companies";
const KEPT = 5;

export function opened(): string[] {
  const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
  return Array.isArray(saved) ? saved.filter((account) => typeof account === "string") : [];
}

export function remember(account: string): void {
  const others = opened().filter((other) => other !== account);
  localStorage.setItem(KEY, JSON.stringify([account, ...others].slice(0, KEPT)));
}
