import { test } from "node:test";
import assert from "node:assert/strict";
import { basketSeries } from "../src/basket.ts";

test("a basket's past value is today's basket at each time's prices", () => {
  // Two stocks, half each, worth $100 together now; one doubled since the first record.
  const prices = { A: [50, 100, 100], B: [200, 200, 200] };
  assert.deepEqual(basketSeries(prices, ["A", "B"], [0.5, 0.5], [100, 200], 100), [75, 100, 100]);
  // One stock alone is its own price, scaled to the token's value.
  assert.deepEqual(basketSeries(prices, ["A"], [1], [100], 342), [171, 342, 342]);
});

test("a time at which a stock has no price has no value, and nothing is made up", () => {
  const prices = { A: [50, null, 100], B: [200, 200, NaN] };
  const v = basketSeries(prices, ["A", "B"], [0.5, 0.5], [100, 200], 100);
  assert.equal(v[0], 75);
  assert.ok(Number.isNaN(v[1]) && Number.isNaN(v[2]));
  // A stock with no record at all: no line.
  assert.deepEqual(basketSeries({ A: [1, 2] }, ["A", "B"], [0.5, 0.5], [2, 2], 100), []);
  assert.deepEqual(basketSeries(prices, [], [], [], 100), []);
  // The shortest record sets the length.
  assert.equal(basketSeries({ A: [1, 2, 3], B: [1, 2] }, ["A", "B"], [0.5, 0.5], [2, 2], 100).length, 2);
  // A stock with no price now cannot be scaled.
  assert.ok(basketSeries({ A: [1] }, ["A"], [1], [0], 100).every(Number.isNaN));
});
