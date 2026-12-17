import { existsSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  define: { global: "globalThis", __HAS_PRICE_HISTORY__: existsSync(new URL("./public/history.json", import.meta.url)) },
  // The app reads contract ids from ../deployments/testnet.json.
  server: { fs: { allow: [".."] } },
  // The first chunk is mostly @stellar/stellar-sdk (~940 kB, ~235 kB gzipped), which the first paint
  // needs to read the contracts. Signing code (passkey kit, wallet kit) is split out and loads later.
  build: { chunkSizeWarningLimit: 1000 },
});
