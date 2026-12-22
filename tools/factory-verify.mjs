// Independent read-only reproduction of the Studio sAI launch. Does not open keys or move assets.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Networks, rpc } from "@stellar/stellar-sdk";
import { client, deployment, explorer } from "./stellar.mjs";
import template from "../deployments/factory-testnet.json" with { type: "json" };
import sample from "../deployments/factory-example-testnet.json" with { type: "json" };
import plan from "../docs/factory-example.json" with { type: "json" };

const net = deployment();
assert.equal(net.passphrase, Networks.TESTNET);
assert.equal(sample.network, "testnet");
assert.equal(template.network, "testnet");
assert.equal(sample.factory, template.factory);
assert.equal(sample.symbol, plan.symbol);
assert.equal(template.usd, net.contracts.usd);
assert.equal(template.guard, net.contracts.guard);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const server = new rpc.Server(net.rpcUrl, { timeout: 30_000 });
async function verifyCode(id, name, expected) {
  const chain = sha(await server.getContractWasmByContractId(id));
  assert.equal(chain, expected, name + " code differs from recorded deployment");
  const file = new URL("../target/wasm32v1-none/release/orbit7_" + name + ".wasm", import.meta.url);
  // Studio code is an optimized build (npm run build:deployed reproduces it from its commit). A
  // local build of a later checkout may differ without the deployment changing, so only report it.
  const local = existsSync(file) ? sha(readFileSync(file)) : null;
  const note = !local ? "matched record" : local === chain ? "matched local build" : "matched record; local build differs, see npm run build:deployed";
  console.log(name, id, chain, note);
}

const [factory, vault] = await Promise.all([
  client(net, sample.factory),
  client(net, sample.vault),
  verifyCode(sample.factory, "factory", template.factoryHash),
  verifyCode(sample.vault, "weighted", template.vaultHash),
]);
const [lookup, cfg, asset, weights, policy, lp, token] = await Promise.all([
  factory.lookup({ creator: sample.creator, symbol: sample.symbol }),
  factory.config(),
  vault.config(),
  vault.target_weights(),
  vault.risk_info(),
  vault.lp_balance({ who: sample.creator }),
  vault.symbol(),
]);
assert.equal(lookup.result, sample.vault);
assert.equal(cfg.result.guard, template.guard);
assert.equal(cfg.result.usd, template.usd);
assert.equal(Buffer.from(cfg.result.vault_hash).toString("hex"), template.vaultHash);
assert.equal(asset.result.admin, sample.creator);
assert.equal(asset.result.guard, template.guard);
assert.equal(asset.result.usd, template.usd);
assert.equal(asset.result.fee_bps, plan.fee_bps);
assert.equal(asset.result.rebalance_interval, BigInt(plan.rebalance_interval));
assert.deepEqual(asset.result.components, plan.components);
assert.deepEqual(weights.result, plan.weights_bps);
assert.equal(policy.result.enabled, true);
// The first deposit leaves 0.1 LP share locked for good (LP_LOCKED).
assert.equal(lp.result, BigInt(plan.seed_usdc) * 10_000_000n - 1_000_000n);
assert.equal(token.result, plan.symbol);
console.log("Verified registry, guard, dollar, creator, basket, risk policy and creator LP shares");
console.log(explorer(sample.createTx));
