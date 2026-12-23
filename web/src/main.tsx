import "@fontsource-variable/martian-mono/wdth.css";
import "@fontsource-variable/mona-sans/wdth.css";
import { Buffer } from "buffer";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

// The prover reads DNS messages with it, and browsers do not have it.
globalThis.Buffer ??= Buffer;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
