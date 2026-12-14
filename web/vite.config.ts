import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  define: { global: "globalThis" },
  // The app reads contract ids from ../deployments/testnet.json.
  server: { fs: { allow: [".."] } },
});
