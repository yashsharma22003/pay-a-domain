import { useCallback, useState } from "react";
import { explain } from "./text.ts";

export type Action = ReturnType<typeof useAction>;

/** Runs one action at a time, and says what it does or why it failed. */
export function useAction() {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const run = useCallback(async <T>(label: string, action: () => Promise<T>) => {
    setBusy(label);
    setError(undefined);
    try {
      return await action();
    } catch (cause) {
      console.error(cause);
      setError(explain(cause));
      return undefined;
    } finally {
      setBusy(undefined);
    }
  }, []);

  return { busy, error, run, say: setBusy };
}
