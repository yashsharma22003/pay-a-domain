import { useSyncExternalStore } from "react";

const CHECK = "#/check";

/** A link to the check page, filled in for a domain if there is one. */
export const checkUrl = (domain = "") => (domain ? `${CHECK}/${domain}` : CHECK);

/**
 * The domain in the address bar, empty if none was entered yet, or undefined
 * on the payment page. After the `#`, so that any static web host will do.
 */
export function useCheckedDomain(): string | undefined {
  const hash = useSyncExternalStore(
    (changed) => {
      addEventListener("hashchange", changed);
      return () => removeEventListener("hashchange", changed);
    },
    () => location.hash,
  );
  if (!hash.startsWith(CHECK)) return undefined;
  return hash.slice(CHECK.length + 1).toLowerCase();
}
