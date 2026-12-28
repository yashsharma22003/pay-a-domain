import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const testFile = (name: string) => `${import.meta.dirname}/test/stand-ins/${name}`;

export default defineConfig(({ mode }) => ({
  // Relative paths, so that the build works from any folder of a web host.
  base: "./",
  plugins: [react()],
  // Only `make browser-test` builds in this mode, into a folder that is never
  // published. Nobody can sign for a real domain in an automated test, so it
  // uses test domains, the registry that trusts the test root, and keys in
  // place of a wallet. The published app contains none of this.
  ...(mode === "test" && {
    build: { outDir: "dist-test" },
    resolve: {
      alias: [
        { find: /^.*\/dns\.ts$/, replacement: testFile("dns.ts") },
        { find: /^.*\/readiness\.ts$/, replacement: testFile("readiness.ts") },
        { find: "@stellar/varial-sdk", replacement: testFile("varial.ts") },
      ],
    },
  }),
}));
