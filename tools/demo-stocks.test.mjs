import test from "node:test";
import assert from "node:assert/strict";
import { ASSETS, BASKETS, STOCKS, TOKENS, demoRecord, postOf } from "./demo-stocks.mjs";

test("a post is one price and one time for every stock, in the contract's order", () => {
  const now = 1_798_400_100_000;
  const t = [
    { symbol: "PLTRBUSDT", lastPrice: "205.26000000", closeTime: now - 60_000 },
    { symbol: "AMDBUSDT", lastPrice: "470.1", closeTime: now + 5_000 }, // ahead of our clock
    { symbol: "MUBUSDT", lastPrice: "0.00000000", closeTime: now - 60_000 },
  ];
  assert.deepEqual(postOf(["AMD", "MU", "NFLX", "PLTR"], t, now), {
    // Nothing traded, or nothing answered: zeros, which the contract reads as "says nothing".
    prices: [47_010_000_000n, 0n, 0n, 20_526_000_000n],
    source_times: [1_798_400_085n, 0n, 0n, 1_798_400_040n],
  });
});

test("the list is forty tokens over stocks the contract carries, and what is on record is that list", () => {
  assert.equal(TOKENS.length, 40);
  assert.equal(new Set(TOKENS.map((t) => t.symbol)).size, 40);
  assert.equal(Object.keys(STOCKS).length + BASKETS.length, 40);
  for (const t of TOKENS) {
    assert.ok(t.symbol.length <= 12 && `Demo ${t.title}`.length <= 32, t.symbol);
    assert.ok(t.components.every((c) => ASSETS.includes(c)), t.symbol);
  }
  const r = demoRecord();
  assert.deepEqual(r.assets, ASSETS);
  assert.deepEqual(r.tokens.map((t) => [t.symbol, t.components]), TOKENS.map((t) => [t.symbol, t.components]));
  assert.ok(r.tokens.every((t) => t.vault && t.started && t.seed));
});
