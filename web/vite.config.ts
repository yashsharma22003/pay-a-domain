import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative paths, so that the build works from any folder of a web host.
  base: "./",
  plugins: [react()],
});
