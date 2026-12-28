// Writes web/src/specs.json: the contract interface of every contract the app reads on load,
// keyed by contract id. The app builds its read clients from this file, so a page's first read
// is one simulation instead of two ledger lookups (instance, then wasm) followed by it.
// Run again after any redeploy or upgrade: `node tools/specs.mjs`. web/tests/specs.test.mjs
// fails when a deployed id is missing from the file.
import { readFileSync, writeFileSync } from "node:fs";
import { contract } from "@stellar/stellar-sdk";

const root = new URL("../", import.meta.url);
const deploy = JSON.parse(readFileSync(new URL("deployments/testnet.json", root)));
const blend = JSON.parse(readFileSync(new URL("deployments/blend-testnet.json", root)));
// The demo's vaults share one interface with every other vault; its price contract has its own.
const demo = JSON.parse(readFileSync(new URL("deployments/demo-testnet.json", root)));
const coins = JSON.parse(readFileSync(new URL("deployments/coins-testnet.json", root)));
const products = JSON.parse(readFileSync(new URL("deployments/products-testnet.json", root)));
const ids = [...new Set([
  ...Object.values(deploy.contracts), deploy.replay.replay,
  blend.pool, blend.navfeed, blend.blend.USDC, demo.prices, coins.prices, deploy.open.guard, products.products[0].vault,
].filter((x) => typeof x === "string" && /^C[A-Z2-7]{55}$/.test(x)))];

const out = {};
for (const id of ids) {
  const c = await contract.Client.from({ contractId: id, networkPassphrase: deploy.passphrase, rpcUrl: deploy.rpcUrl });
  out[id] = c.spec.entries.map((e) => e.toXDR("base64"));
  console.log(id, out[id].length, "entries");
}
writeFileSync(new URL("web/src/specs.json", root), JSON.stringify(out) + "\n");
