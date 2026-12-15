import { test } from "node:test";
import assert from "node:assert/strict";
import { presets, equal, symbols, validate, callArgs } from "../src/factoryPlan.ts";
const base = {
  symbol: "sAI",
  components: ["MSFT", "AAPL"],
  weights_bps: [5000, 5000],
  rebalance_interval: 86400,
  fee_bps: 0,
  seed_usdc: 25,
};
test("equal splits conserve all 10000 bps and each preset can be submitted", () => {
  for (let n = 2; n <= 7; n++)
    assert.equal(
      Object.values(equal(symbols.slice(0, n))).reduce((a, b) => a + b),
      10000,
    );
  for (const { allocations, symbol } of presets)
    assert.equal(
      validate({ ...base, symbol, components: Object.keys(allocations), weights_bps: Object.values(allocations) }),
      null,
    );
});
test("bad symbols, duplicate legs, imprecision and out of range policies are refused before signing", () => {
  for (const invalid of [
    { symbol: "sMAG7" },
    { symbol: "s!!" },
    { components: ["AAPL", "AAPL"] },
    { components: ["AAPL", "ABC"] },
    { weights_bps: [9900, 99] },
    { weights_bps: [10000, 0] },
    { weights_bps: [0.5, 9999.5] },
    { fee_bps: 101 },
    { seed_usdc: 24 },
    { seed_usdc: 25.5 },
    { rebalance_interval: 86400 * 366 },
  ])
    assert.throws(() => callArgs({ ...base, ...invalid }, "owner"));
});
test("contract arguments preserve seven decimal places, seconds and basis points", () => {
  const { creator, spec, seed } = callArgs(base, "owner");
  assert.equal(creator, "owner");
  assert.equal(seed, 250000000n);
  assert.equal(spec.rebalance_interval, 86400n);
  assert.deepEqual(spec.weights_bps, [5000, 5000]);
  assert.ok(!("seed_usdc" in spec));
});
