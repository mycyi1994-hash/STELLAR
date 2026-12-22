import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The Build tab links ./orbit7-sdk-<version>.tgz. Every version, the current one too, is a file in
// public/, so an install line once given keeps working: `npm run keep -w web` packs the current one
// there, and a test fails while it is missing. A build packs the SDK again (`npm pack` runs its
// prepack, tsc; nothing is published) and stops if the files inside differ from the kept ones: the
// SDK changed, so its version has to change too, or it has to be kept again.
function sdkTarball(): Plugin {
  return {
    name: "orbit7-sdk-tarball",
    apply: "build",
    closeBundle() {
      const temp = mkdtempSync(join(tmpdir(), "orbit7-sdk-"));
      try {
        const sdk = fileURLToPath(new URL("../sdk", import.meta.url));
        const out = execFileSync("npm", ["pack", sdk, "--json", "--pack-destination", temp], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
        const name: string = JSON.parse(out)[0].filename;
        const [fresh, kept] = [join(temp, name), fileURLToPath(new URL(`./public/${name}`, import.meta.url))];
        const files = (file: string) => execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
        const read = (file: string, path: string) => execFileSync("tar", ["-xOzf", file, path]);
        const same = existsSync(kept) && files(kept).join() === files(fresh).join() && files(fresh).every((path) => read(kept, path).equals(read(fresh, path)));
        if (!same) throw new Error(`web/public/${name} is not this SDK: change the SDK's version, or run "npm run keep -w web"`);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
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
