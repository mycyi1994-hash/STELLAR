import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The Build tab links ./orbit7-sdk-<version>.tgz in production builds. Pack it into every build's
// output (a plain `vite build` too), so the link never 404s. Earlier versions are kept in public/, so an
// install line once given keeps working. `npm pack` runs the SDK's prepack (tsc)
// and writes only to the output folder; nothing is published.
function sdkTarball(): Plugin {
  let outDir = "dist";
  return {
    name: "orbit7-sdk-tarball",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      execFileSync("npm", ["pack", fileURLToPath(new URL("../sdk", import.meta.url)), "--pack-destination", outDir], { stdio: "ignore" });
    },
  };
}

export default defineConfig({
  plugins: [react(), sdkTarball()],
  base: "./",
  define: { global: "globalThis", __SDK_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("../sdk/package.json", import.meta.url), "utf8")).version), __HAS_PRICE_HISTORY__: existsSync(new URL("./public/history.json", import.meta.url)) },
  // The app reads contract ids from ../deployments/testnet.json.
  server: { fs: { allow: [".."] } },
  // The first chunk is mostly @stellar/stellar-sdk (~940 kB, ~235 kB gzipped), which the first paint
  // needs to read the contracts. Signing code (passkey kit, wallet kit) is split out and loads later.
  build: { chunkSizeWarningLimit: 1000 },
});
