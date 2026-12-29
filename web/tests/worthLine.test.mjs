import { test } from "node:test";
import assert from "node:assert/strict";
import { priceAt, worthLine } from "../src/worthLine.ts";

const D7 = 10_000_000n;
const series = { t0: 0, step: 10, v: [100, 100, null, 110, 120] };
const price = (_token, t) => priceAt(series, t);

test("a price is the last one recorded by then", () => {
  assert.equal(priceAt(series, 25), 100);
  assert.equal(priceAt(series, 30), 110);
  assert.equal(priceAt(series, 500), 120);
  assert.equal(priceAt({ t0: 50, step: 10, v: [null, 7] }, 0), 7);
  assert.equal(priceAt({ t0: 0, step: 10, v: [null] }, 0), null);
});

test("the line is told back from what the account is worth now", () => {
  // $1,000 came at 5, $200 of it bought two tokens at 12, and they are worth $240 now.
  const items = [
    { id: "3", kind: "fill", at: 12, tx: "b", buy: true, usd: 200n * D7, shares: 2n * D7 },
    { id: "2", kind: "order", at: 11, tx: "a", buy: true, usd: 200n * D7 },
    { id: "1", kind: "cash_in", at: 5, tx: "c", usd: 1000n * D7 },
  ];
  const line = worthLine({ total: 1040, held: { sMAG7: 2 }, items, price, from: 0, now: 40, count: 35 });
  const at = (t) => line.filter((p) => p.t <= t).at(-1).v;
  assert.equal(line.at(-1).v, 1040);
  assert.equal(line[0].t, 5);
  assert.equal(at(6), 1000);
  assert.equal(at(20), 1000);
  assert.equal(at(31), 1020);
});

test("liquidity, a loan and an order move no worth; a transfer does", () => {
  const items = [
    { id: "4", kind: "lend_in", at: 33, tx: "d", usd: 50n * D7 },
    { id: "3", kind: "bin_add", at: 32, tx: "c", shares: 1n * D7, usd: 10n * D7 },
    { id: "2", kind: "receive", at: 31, tx: "b", shares: 2n * D7 },
    { id: "1", kind: "cash_in", at: 1, tx: "a", usd: 100n * D7 },
  ];
  // Two tokens at 110 were received; one of them is in a pool, counted at 110.
  const line = worthLine({ total: 330, held: { sMAG7: 1 }, items, price, from: 0, now: 40, count: 39 });
  assert.equal(line.at(-1).v, 330);
  assert.equal(line.find((p) => p.t >= 34).v, 320);
  assert.equal(line.find((p) => p.t >= 20 && p.t < 31).v, 100);
});

test("a record that begins too late ends the line where it stops making sense", () => {
  const items = [{ id: "1", kind: "fill", at: 30, tx: "a", buy: true, usd: 220n * D7, shares: 3n * D7 }, { id: "0", kind: "order", at: 2, tx: "z", buy: true }];
  const line = worthLine({ total: 120, held: { sMAG7: 1 }, items, price, from: 0, now: 40, count: 40 });
  assert.ok(line[0].t >= 30);
  assert.equal(line.at(-1).v, 120);
});

test("liquidity in a pool that is not counted went out", () => {
  const items = [{ id: "2", kind: "bin_add", at: 20, tx: "b", pool: "old", usd: 75n * D7, shares: 0n }, { id: "1", kind: "cash_in", at: 5, tx: "a", usd: 1000n * D7 }];
  const line = worthLine({ total: 925, held: {}, items, price, from: 0, now: 40, count: 35, counted: (p) => p !== "old" });
  assert.equal(line[0].v, 1000);
  assert.equal(line.at(-1).v, 925);
});

test("the line begins with the account's first money", () => {
  const items = [{ id: "2", kind: "cash_in", at: 20, tx: "b", usd: 500n * D7 }, { id: "1", kind: "cash_in", at: 12, tx: "a", usd: 500n * D7 }, { id: "0", kind: "order", at: 2, tx: "z", buy: true }];
  const line = worthLine({ total: 1000, held: {}, items, price, from: 0, now: 40, count: 38 });
  assert.ok(line[0].t >= 12 && line[0].t < 14);
  assert.equal(line[0].v, 500);
  assert.equal(line.at(-1).v, 1000);
});
