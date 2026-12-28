import { useCallback, useState } from "react";
import { explain } from "./text.ts";

export type Action = ReturnType<typeof useAction>;

/**
 * Runs one action at a time, and says what it does or why it failed. `run`
 * answers whether it worked, so that a form keeps its text if it did not.
 */
export function useAction() {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const run = useCallback(async (label: string, action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(label);
    setError(undefined);
    try {
      await action();
      return true;
    } catch (cause) {
      console.error(cause);
      setError(explain(cause));
      return false;
    } finally {
      setBusy(undefined);
    }
  }, []);

  return { busy, error, run, say: setBusy };
}
