import { useMemo, useSyncExternalStore } from "react";

/** Everything after the `#`, so that any static web host will do. */
export type Route =
  | { page: "home" }
  | { page: "check"; domain: string }
  | { page: "get paid"; domain: string }
  | { page: "open" }
  | { page: "company"; account: string; payee: string }
  | { page: "sign"; proposal: string };

/** A link to the check page, filled in for a domain if there is one. */
export const checkUrl = (domain = "") => link("check", domain);
export const getPaidUrl = (domain = "") => link("get-paid", domain);
export const openUrl = "#/open";
export const companyUrl = (account: string, payee = "") => link("company", account, payee);

/** For the next admin. The link itself holds what there is to sign. */
export const signUrl = (proposal: string) => link("sign", proposal);

const link = (...parts: string[]) => `#/${parts.filter(Boolean).join("/")}`;

/** The full address of a page, to send to someone else. */
export const shareable = (url: string) => new URL(url, location.href).href;

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    (changed) => {
      addEventListener("hashchange", changed);
      return () => removeEventListener("hashchange", changed);
    },
    () => location.hash,
  );
  return useMemo(() => routeOf(hash), [hash]);
}

function routeOf(hash: string): Route {
  const [, page, first = "", second = ""] = hash.split("/");
  switch (page) {
    case "check":
      return { page: "check", domain: first.toLowerCase() };
    case "get-paid":
      return { page: "get paid", domain: first.toLowerCase() };
    case "open":
      return { page: "open" };
    case "company":
      return { page: "company", account: first.toUpperCase(), payee: second };
    case "sign":
      return { page: "sign", proposal: first };
    default:
      return { page: "home" };
  }
}
