import test from "node:test";
import assert from "node:assert/strict";
import { series } from "../src/klines.ts";

test("candles of several stocks share one clock, and a quiet step keeps the price before it", () => {
  const a = [[0, 1], [10, 2], [20, 3], [30, 4]];
  const b = [[10, 5], [30, 7]]; // starts later, and nobody traded at 20
  assert.deepEqual(series([a, b], 10), { t0: 10, n: 3, rows: [[2, 3, 4], [5, 5, 7]] });
});

test("a stock without candles is left out, and none at all is no series", () => {
  assert.deepEqual(series([[[0, 1], [10, 2]], []], 10), { t0: 0, n: 2, rows: [[1, 2], []] });
  assert.equal(series([[], []], 10), null);
});
