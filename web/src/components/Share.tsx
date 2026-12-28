import { useState } from "react";

/** Copies something the visitor has to send to the next person. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState<string>();
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(text), console.error)}
    >
      {copied === text ? "Copied" : label}
    </button>
  );
}
