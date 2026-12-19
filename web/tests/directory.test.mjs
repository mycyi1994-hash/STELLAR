import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decodePlan,
  deserialize,
  editLibrary,
  forWallet,
  identity,
  readRoute,
  vaultRoute,
  within,
} from "../src/directory.ts";
import { validate } from "../src/factoryPlan.ts";
import example from "../../deployments/factory-example-testnet.json" with { type: "json" };
import preset from "../../docs/factory-example.json" with { type: "json" };

test("share links contain only valid public discovery keys", () => {
  const { creator, symbol } = example;
  const path = vaultRoute(example);
  assert.equal(path, "#studio/factory/" + creator + "/sAI");
  assert.deepEqual(readRoute(path), { creator, symbol });
  assert.deepEqual(identity(example.vault, symbol), { creator: example.vault, symbol });
  for (const bad of [
    path + "/other",
    path + "?seed=1",
    path.replace(creator, "C".repeat(56)),
    path.replace(creator, "secret"),
    path.replace("sAI", "sMAG7"),
    path.replace("sAI", "%73AI"),
  ])
    assert.equal(readRoute(bad), "invalid");
  assert.equal(readRoute("#studio/factory/explore"), "directory");
  assert.equal(readRoute("#studio"), "build");
});
test("wallet scopes and recent lists are independent, bounded and idempotent", () => {
  const { creator, symbol, vault, factory } = example;
  const key = { creator, symbol, vault };
  const empty = deserialize(null);
  assert.notEqual(forWallet(factory), forWallet(factory, creator));
  assert.notEqual(forWallet(factory, creator), forWallet(factory, vault));
  assert.notEqual(forWallet(factory, creator), forWallet(vault, creator));
  let list = editLibrary(empty, "visit", example);
  list = editLibrary(list, "visit", key);
  assert.deepEqual(list.recent, [key]);
  list = editLibrary(list, "toggle", key);
  const second = { creator: vault, symbol, vault: factory };
  list = editLibrary(list, "toggle", second);
  assert.equal(list.saved.length, 2);
  list = editLibrary(list, "toggle", second);
  for (let i = 0; i < 13; i++) list = editLibrary(list, "visit", { ...key, symbol: "sT" + i });
  assert.equal(list.recent.length, 12);
  assert.equal(list.recent[0].symbol, "sT12");
  assert.deepEqual(editLibrary(list, "clear"), { saved: [key], recent: [] });
  assert.deepEqual(empty, { saved: [], recent: [] });
});
test("invalid local records never become links and extra properties are removed", () => {
  const { creator, symbol, vault } = example;
  assert.deepEqual(deserialize("oops"), { recent: [], saved: [] });
  const items = [
    null,
    { ...example, creator: "bad" },
    { ...example, symbol: "<a>" },
    { ...example, vault: "wrong" },
    example,
    example,
  ];
  assert.deepEqual(deserialize(JSON.stringify({ saved: items })), {
    recent: [],
    saved: [{ creator, symbol, vault }],
  });
});
test("import accepts only complete, correctly typed plans within factory bounds", () => {
  const decode = (x) => decodePlan(JSON.stringify(x), validate);
  assert.deepEqual(decode(preset), preset);
  for (const x of [
    {},
    null,
    [],
    { ...preset, weights_bps: null },
    { ...preset, extra: 1 },
    { ...preset, seed_usdc: "100" },
    { ...preset, components: ["NVDA", "MSFT", "NVDA"] },
    { ...preset, components: [null, {}] },
    { ...preset, symbol: ["sAA"] },
    { ...preset, rebalance_interval: 86000 },
    { ...preset, fee_bps: -1 },
    { ...preset, weights_bps: [4200, 2000, 1000] },
  ])
    assert.throws(() => decode(x));
  assert.throws(() => decodePlan("x".repeat(16500), validate), /16 KB/);
  assert.throws(() => decodePlan("{", validate), /valid JSON/);
});
test("timed out reads fail closed", async () => {
  assert.equal(await within(Promise.resolve(42), 50), 42);
  await assert.rejects(within(new Promise(() => {}), 2), /too long/);
});

test("fitWeights scales any split to exactly 100% and keeps its proportions", async () => {
  const { fitWeights } = await import("../src/directory.ts");
  assert.deepEqual(fitWeights({ AMZN: 4100, MSFT: 3500, GOOGL: 2500 }), { AMZN: 4060, MSFT: 3465, GOOGL: 2475 });
  assert.deepEqual(fitWeights({ NVDA: 4500, MSFT: 3000, GOOGL: 2000, AAPL: 2000 }), { NVDA: 3913, MSFT: 2609, GOOGL: 1739, AAPL: 1739 });
  for (const w of [{ A: 1, B: 1, C: 1 }, { A: 9000, B: 9000 }, { A: 1, B: 9999, C: 333 }]) {
    const out = fitWeights(w);
    assert.equal(Object.values(out).reduce((a, b) => a + b, 0), 10000);
  }
  assert.deepEqual(fitWeights({ A: 0, B: 0 }), { A: 0, B: 0 });
  assert.deepEqual(fitWeights({ A: 5000, B: 5000 }), { A: 5000, B: 5000 });
});

test("parseLookup reads an address and a ticker typed together, nothing else", async () => {
  const { parseLookup } = await import("../src/directory.ts");
  const { creator } = example;
  assert.deepEqual(parseLookup(creator + " sAI"), { creator, symbol: "sAI" });
  assert.deepEqual(parseLookup("  " + creator + "   ai "), { creator, symbol: "sAI" });
  assert.deepEqual(parseLookup(creator.toLowerCase() + " SAI"), { creator, symbol: "sAI" });
  for (const bad of ["", "sAI", creator, creator + " sAI extra", "GABC sAI", creator + " MAG7", creator + " s"])
    assert.equal(parseLookup(bad), null, bad);
});
