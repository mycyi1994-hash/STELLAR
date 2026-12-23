import { test } from "node:test";
import assert from "node:assert/strict";
import { LEVELS, blocksFrom, fitBlocks, heft, layoutBlocks, split } from "../src/bins.ts";
import { CONFIG, binOf, curve, split as toolSplit } from "../../tools/pool.mjs";

test("the three shapes: even, a bell beside the price, and its mirror", () => {
  assert.deepEqual(blocksFrom("spot", 4), [5, 5, 5, 5, 5, 5, 5, 5]);
  // Lowest price first: the far end of the dollar side, up to the price, then away from it again.
  const c = blocksFrom("curve", 5);
  assert.deepEqual(c, [1, 1, 5, 9, 10, 10, 9, 5, 1, 1]);
  const b = blocksFrom("bidask", 5);
  assert.deepEqual(b, [10, 9, 5, 1, 1, 1, 1, 5, 9, 10]);
  // A bell is smooth: no step of more than a third of the height between neighbours of twenty.
  const wide = blocksFrom("curve", 20).slice(20);
  assert.ok(wide.every((v, i) => i === 0 || Math.abs(v - wide[i - 1]) <= 2));
  assert.ok(wide.every((v) => v >= 1 && v <= LEVELS));
  assert.equal(heft("curve", 0, 1), 1);
});

test("a split loses nothing: what rounding leaves goes to the first", () => {
  for (const total of [1n, 7n, 10_000_000n, 123_456_789n]) {
    for (const shape of ["spot", "curve", "bidask"]) {
      const parts = split(total, blocksFrom(shape, 7));
      assert.equal(parts.reduce((a, b) => a + b, 0n), total);
      assert.ok(parts.every((p) => p >= 0n));
    }
  }
  assert.deepEqual(split(0n, [1, 2]), [0n, 0n]);
  assert.deepEqual(split(10n, []), []);
  // The seeding script splits the same way.
  assert.deepEqual(toolSplit(1000n, curve(4)), split(1000n, [4, 3, 2, 1]));
});

test("a drawing puts the token above the active bin and dollars below it, each bin by its blocks", () => {
  // Two bins a side: one and three blocks of dollars, two and two of the token.
  const offers = layoutBlocks(3, [1, 3, 2, 2], 40n, 40n);
  assert.deepEqual(offers, [
    { id: 4, x: 20n, y: 0n },
    { id: 5, x: 20n, y: 0n },
    { id: 1, x: 0n, y: 10n },
    { id: 2, x: 0n, y: 30n },
  ]);
  assert.ok(offers.every((o) => o.id !== 3));
  // A column with no block is left out, and its side's amount goes to the columns that have some.
  assert.deepEqual(layoutBlocks(0, [0, 4, 0, 0], 50n, 50n), [{ id: -1, x: 0n, y: 50n }]);
  // Blocks stacked on one bin take that much more of the side.
  const stacked = layoutBlocks(0, [5, 5, 5, 5, 10, 5], 0n, 150n).concat(layoutBlocks(0, [5, 5, 5, 5, 10, 5], 200n, 0n));
  assert.deepEqual(stacked.map((o) => [o.id, o.x, o.y]), [[-3, 0n, 50n], [-2, 0n, 50n], [-1, 0n, 50n], [1, 50n, 0n], [2, 100n, 0n], [3, 50n, 0n]]);
  // Nothing drawn, or nothing to put: no offer.
  assert.deepEqual(layoutBlocks(0, [0, 0, 0, 0], 10n, 10n), []);
  assert.deepEqual(layoutBlocks(0, blocksFrom("curve", 20), 0n, 0n), []);
  // Simple is Spot over twenty bins a side: forty even offers.
  const simple = layoutBlocks(0, blocksFrom("spot", 20), 20_000_000n, 40_000_000n);
  assert.equal(simple.length, 40);
  assert.ok(simple.filter((o) => o.x > 0n).every((o) => o.x === 1_000_000n) && simple.filter((o) => o.y > 0n).every((o) => o.y === 2_000_000n));
});

test("a drawing keeps its picture when the number of bins changes", () => {
  assert.deepEqual(fitBlocks([2, 4, 6, 8], 2), [2, 4, 6, 8]);
  // Twice the columns: the same slope on each side.
  assert.deepEqual(fitBlocks([0, 10, 10, 0], 3), [0, 5, 10, 10, 5, 0]);
  assert.deepEqual(fitBlocks(blocksFrom("spot", 10), 30), blocksFrom("spot", 30));
  // Blocks are whole and within the grid, whatever comes in.
  assert.deepEqual(fitBlocks([99, -3, NaN, 4.4], 2), [10, 0, 0, 4]);
  assert.deepEqual(fitBlocks([], 2), blocksFrom("spot", 2));
});

test("the pool was started in the bin its price falls in", () => {
  assert.equal(binOf(100), 0);
  assert.equal(binOf(100.05), 0);
  assert.equal(binOf(100.15), 1);
  assert.equal(binOf(99.99), -1);
  assert.equal(CONFIG.bin_step_bps, 10);
});
