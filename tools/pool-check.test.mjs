import test from "node:test";
import assert from "node:assert/strict";
import { judge } from "./pool-check.mjs";

const now = 1_798_470_000;
const oracle = { sep40: true, functions: ["lastprice", "decimals", "stocks"], decimals: 8 };
const guard = { reason: 0, state: 0, regular: true, nextOpen: 0, strict: true, coins: false };
const stock = (more = {}) => ({ token: "CART".padEnd(56, "A"), name: "sharesX", decimals: 7, price: 342.28, time: now - 20, functions: ["balance"], guarded: true, listed: { ticker: "AAPL", shares: "One", unit: "Token" }, collateral: { decimals: 7, lends: 47.5 }, ...more });
const usdc = { token: "CAQC".padEnd(56, "A"), name: "USDC", decimals: 7, price: 1, time: now, functions: ["balance"], guarded: false };
const stops = (x) => judge({ oracle, guard, now, ...x }).filter(([s]) => s === "STOP").map(([, t]) => t);

test("a pool on the strict guard is ready", () => {
  assert.deepEqual(stops({ reserves: [stock(), usdc] }), []);
});

test("an oracle that does not answer SEP-40, or has no price for one of the reserves, stops the pool", () => {
  assert.match(stops({ oracle: { sep40: false, functions: [], decimals: 0 }, reserves: [usdc] })[0], /SEP-40/);
  assert.match(stops({ reserves: [stock(), { ...usdc, price: null }] })[0], /no price for it/);
  assert.match(stops({ reserves: [stock({ time: now - 90_000 }), usdc] })[0], /25 hours old/);
});

test("no price while the guard refuses is said to be on purpose, and does not stop the pool", () => {
  const shut = { ...guard, reason: 4, state: 1, nextOpen: now + 3_600 };
  const said = judge({ oracle, guard: shut, now, reserves: [stock({ price: null }), usdc] });
  assert.equal(said.filter(([s]) => s === "STOP").length, 0);
  assert.ok(said.some(([s, t]) => s === "note" && /on purpose: #4/.test(t)));
  // The dollar is not the guard's to price: without one, the pool cannot work.
  assert.equal(stops({ guard: shut, reserves: [stock({ price: null }), { ...usdc, price: null }] }).length, 1);
});

test("no price while the market is open stops the pool: nothing says the oracle works", () => {
  const dead = (more) => stops({ guard: { ...guard, reason: 5, ...more }, reserves: [stock({ price: null }), usdc] });
  assert.match(dead({})[0], /although the market is open: #5/);
  assert.equal(dead({ strict: false, regular: false }).length, 1);
  // Outside 09:30 to 16:00 the strict guard is meant to be silent.
  assert.deepEqual(dead({ regular: false }), []);
});

test("a token that counts in shares must be listed as one, and a split only it has counted is named", () => {
  assert.match(stops({ reserves: [stock({ functions: ["convert_to_assets"] }), usdc] })[0], /ten times too much/);
  const share = { ticker: "AAPL", shares: "Reported", unit: "Share", min: 9_000_000n, max: 12_000_000n };
  assert.deepEqual(stops({ reserves: [stock({ functions: ["convert_to_assets"], listed: share, ratio: 10_200_000n }), usdc] }), []);
  assert.match(stops({ reserves: [stock({ price: null, listed: share, ratio: 102_000_000n }), usdc] })[0], /reports 10\.2 shares a token/);
});

test("a pool that lends more than the worst night left is stopped", () => {
  assert.equal(stops({ reserves: [stock({ collateral: { decimals: 7, lends: 80 } }), usdc] }).length, 0); // 20%, against 13% and 5
  assert.match(stops({ reserves: [stock({ collateral: { decimals: 7, lends: 83 } }), usdc] })[0], /fall of 17%/);
  const meta = stock({ listed: { ticker: "META", shares: "One", unit: "Token" }, collateral: { decimals: 7, lends: 75 } });
  assert.match(stops({ reserves: [meta, usdc] })[0], /24\.5%/);
  assert.match(stops({ reserves: [stock({ collateral: { decimals: 6, lends: 47.5 } }), usdc] })[0], /7 decimals and the pool was told 6/);
});

test("who can change the oracle is asked, and the guard's hours are said", () => {
  const said = judge({ oracle: { ...oracle, functions: ["lastprice", "decimals", "set_price", "upgrade"] }, guard: null, now, reserves: [usdc] }).map(([, t]) => t).join("\n");
  assert.match(said, /set_price, upgrade/);
  assert.match(said, /Ask it on a Sunday/);
  assert.match(judge({ oracle, guard, now, reserves: [stock()] }).map(([, t]) => t).join("\n"), /09:30 to 16:00/);
});
