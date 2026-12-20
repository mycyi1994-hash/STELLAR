// Run an isolated PriceGuard transaction for one lab scene. The default output is a dry run.
import { readFile } from "node:fs/promises";
import { cases, evaluate } from "../web/src/labModel.ts";
import { matches, probe } from "../web/src/labProbe.ts";
import deploy from "../deployments/testnet.json" with { type: "json" };

const FLAGS = ["--submit", "--both"];
const args = process.argv.slice(2);
const scenes = cases.filter((c) => c.id !== "borrow" && c.id !== "crash");
const [id, param] = args.filter((v) => !FLAGS.includes(v));
const c = scenes.find((c) => c.id === id);
const both = args.includes("--both");
if (!c || args.some((v) => v.startsWith("--") && !FLAGS.includes(v)) || (both && id !== "outvoted")) {
  console.log("Usage: node --experimental-strip-types tools/lab.mjs <scene> [value] [--both] [--submit]");
  console.log("--both (outvoted only): Binance is wrong too, in the opposite direction.");
  for (const item of scenes) console.log(item.id, item.control, item.min, "to", item.max, "step", item.step, "default", item.start);
  process.exit(id || args.length ? 1 : 0);
}
const value = param === undefined ? c.start : Number(param);
const example = evaluate(c, value, deploy, { both });
console.log(c.name, example.decision, example.detail, "PriceGuard reason", example.reason);
if (example.offHours) console.log("Outside regular NYSE hours the check sits out: reason", example.offHours.reason);
if (args.includes("--submit")) {
  const wasm = await readFile(new URL("../web/public/lab-fixture.wasm", import.meta.url));
  const receipt = await probe(deploy, example, wasm, console.log);
  console.log(JSON.stringify({ at: new Date().toISOString(), id, value, ...(both ? { both } : {}), ...receipt }));
  if (receipt.third) console.log(receipt.reason ? "NVDA held, reason " + receipt.reason : "NVDA priced at $" + (receipt.price / 100).toFixed(2),
    receipt.regular ? "(regular hours: the check voted)" : "(off-hours: the check sat out)");
  console.log("https://stellar.expert/explorer/testnet/tx/" + receipt.tx);
  if (receipt.pricesTx) console.log("https://stellar.expert/explorer/testnet/tx/" + receipt.pricesTx);
  if (!matches(receipt)) process.exitCode = 1;
} else console.log("Dry run. --submit sends only the PriceGuard check to testnet.");
