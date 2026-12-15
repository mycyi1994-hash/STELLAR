// Run an isolated PriceGuard transaction for one lab scene. The default output is a dry run.
import { readFile } from "node:fs/promises";
import { cases, evaluate } from "../web/src/labModel.ts";
import { probe } from "../web/src/labProbe.ts";
import deploy from "../deployments/testnet.json" with { type: "json" };

const args = process.argv.slice(2);
const scenes = cases.filter((c) => c.id !== "borrow" && c.id !== "crash");
const [id, param] = args.filter((v) => v !== "--submit");
const c = scenes.find((c) => c.id === id);
if (!c || args.some((v) => v.startsWith("--") && v !== "--submit")) {
  console.log("Usage: node --experimental-strip-types tools/lab.mjs <scene> [value] [--submit]");
  for (const item of scenes) console.log(item.id, item.control, item.min, "to", item.max, "step", item.step, "default", item.start);
  process.exit(id || args.length ? 1 : 0);
}
const example = evaluate(c, param === undefined ? c.start : Number(param), deploy);
console.log(c.name, example.decision, example.detail, "PriceGuard reason", example.reason);
if (args.includes("--submit")) {
  const wasm = await readFile(new URL("../web/public/lab-fixture.wasm", import.meta.url));
  const receipt = await probe(deploy, example, wasm, console.log);
  console.log(JSON.stringify({ at: new Date().toISOString(), id, value: param === undefined ? c.start : Number(param), ...receipt }));
  console.log("https://stellar.expert/explorer/testnet/tx/" + receipt.tx);
  if (receipt.reason !== receipt.expected) process.exitCode = 1;
} else console.log("Dry run. --submit sends only the PriceGuard check to testnet.");
