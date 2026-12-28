import test from "node:test";
import assert from "node:assert/strict";
import { ASSETS, BASKETS, COINS, COIN_TOKENS, OPEN, SHELVES, STOCKS, TOKENS, demoRecord, demoRecords, marketOf, postOf } from "./demo-stocks.mjs";
import { deployment } from "./stellar.mjs";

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

test("a coin is read in its own pair and a stock as its token", () => {
  assert.equal(marketOf("BTC"), "BTCUSDT");
  assert.equal(marketOf("COIN"), "COINBUSDT"); // Coinbase, not a coin
  const now = 1_798_400_100_000;
  assert.deepEqual(postOf(["BTC", "COIN"], [{ symbol: "BTCUSDT", lastPrice: "48201.86", closeTime: now - 60_000 }, { symbol: "COINBUSDT", lastPrice: "97.7", closeTime: now - 60_000 }], now).prices, [4_820_186_000_000n, 9_770_000_000n]);
});

test("the coin shelf: twelve coins, four baskets of them and four with stocks, each on the guard that can price it", () => {
  assert.equal(COIN_TOKENS.length, 20);
  assert.equal(new Set([...TOKENS, ...COIN_TOKENS].map((t) => t.symbol)).size, 60);
  assert.equal(Object.keys(COINS).filter((c) => c in STOCKS).length, 0);
  const [, coins] = demoRecords();
  assert.deepEqual(coins.assets, SHELVES[1].assets);
  assert.deepEqual(coins.tokens.map((t) => [t.symbol, t.components]), COIN_TOKENS.map((t) => [t.symbol, t.components]));
  const guard = deployment().open.guard;
  for (const t of coins.tokens) {
    assert.ok(t.vault && t.started && t.seed, t.symbol);
    // Only what Stellar's own oracles price is on that guard, and all of it is.
    assert.equal(t.guard, t.components.every((c) => OPEN.includes(c)) ? guard : undefined, t.symbol);
  }
});
