import assert from "node:assert/strict";
import test from "node:test";
import { Asset, Networks, contract, xdr } from "@stellar/stellar-sdk";
import { existsSync, readFileSync } from "node:fs";
import { isolatedConfig } from "../src/labProbe.ts";
import config from "../../deployments/testnet.json" with { type: "json" };

const [primary, check] = ["CAAPM7F2N5M7XPV4RXPQCPYRMYFSPCNHWPRBRG3YPD3V33RG2HQMG3WQ", "CDT4RNMRWTNE7Y24QGZKPKEWT33FV73TODDAO6ZWRIZJSZ4KM3AP2WY2"];
const cfg = isolatedConfig(config.guard, primary, check, Networks.TESTNET);

test("the lab guard copy uses only its two fixtures, never the live relays, relayer pin or dollar oracle", () => {
  const live = new Set([...Object.values(config.contracts), config.relayer, ...Object.values(config.relayers ?? {}), config.guard.dollar.Checked.oracle]);
  const used = [cfg.clock, cfg.primary, cfg.backup, cfg.check];
  for (const id of used) assert.ok(!live.has(id), id + " is a live contract");
  assert.deepEqual([cfg.clock, cfg.primary, cfg.backup], [primary, primary, check]);
  assert.equal(cfg.check, Asset.native().contractId(Networks.TESTNET));
  assert.deepEqual([cfg.pins.tag, cfg.dollar.tag], ["Unpinned", "Unchecked"]);
  assert.equal(cfg.max_gap_bps, config.guard.max_gap_bps);
  assert.equal(cfg.backup_max_age, config.guard.check_max_age);
  assert.equal(cfg.primary_max_age, config.guard.check_max_age);
});

test("one source wrong gives the guard a third fixture as its check source", () => {
  const third = "CB2IOIOUKBU44S6YHOLLYDSBTVFIIMXOHEVZB5SJIPVPDXP6LRRLP4TN";
  const three = isolatedConfig(config.guard, primary, check, Networks.TESTNET, third);
  assert.deepEqual([three.clock, three.primary, three.backup, three.check], [primary, primary, check, third]);
  assert.deepEqual([three.pins.tag, three.dollar.tag], ["Unpinned", "Unchecked"]);
});

// The deployed guard's own contract spec must accept the config: the old `{ ...deployment.guard }`
// spread passed `{ Pinned: {...} }`, which the SDK encoder refuses ("no such enum entry").
const guardWasm = new URL("../../target/wasm32v1-none/release/orbit7_guard.wasm", import.meta.url);
test("the config encodes against the guard constructor spec", { skip: !existsSync(guardWasm) && "no local guard build" }, () => {
  const spec = contract.Spec.fromWasm(readFileSync(guardWasm));
  const [arg] = spec.funcArgsToScVals("__constructor", { cfg });
  assert.ok(arg instanceof xdr.ScVal);
  assert.throws(() => spec.funcArgsToScVals("__constructor", { cfg: { ...config.guard, clock: primary, primary, check } }), /enum entry/);
});
