import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, reach, split, toggle, weights } from "../src/bins.ts";
import { CONFIG, binOf, curve, split as toolSplit } from "../../tools/pool.mjs";

test("the three shapes: even, most next to the price, most at the far end", () => {
  assert.deepEqual(weights(4, "spot"), [1, 1, 1, 1]);
  assert.deepEqual(weights(4, "curve"), [4, 3, 2, 1]);
  assert.deepEqual(weights(4, "bidask"), [1, 2, 3, 4]);
  assert.deepEqual(weights(0, "curve"), []);
});

test("a split loses nothing: what rounding leaves goes to the first bin", () => {
  for (const total of [1n, 7n, 10_000_000n, 123_456_789n]) {
    for (const shape of ["spot", "curve", "bidask"]) {
      const parts = split(total, weights(7, shape));
      assert.equal(parts.reduce((a, b) => a + b, 0n), total);
      assert.ok(parts.every((p) => p >= 0n));
    }
  }
  assert.deepEqual(split(0n, [1, 2]), [0n, 0n]);
  assert.deepEqual(split(10n, []), []);
  // The seeding script splits the same way.
  assert.deepEqual(toolSplit(1000n, curve(4)), split(1000n, weights(4, "curve")));
});

test("a deposit puts the token above the active bin and dollars below it, never in it", () => {
  const offers = layout(3, 2, 3, 30n, 20n, "spot");
  assert.deepEqual(offers, [
    { id: 4, x: 10n, y: 0n },
    { id: 5, x: 10n, y: 0n },
    { id: 6, x: 10n, y: 0n },
    { id: 2, x: 0n, y: 10n },
    { id: 1, x: 0n, y: 10n },
  ]);
  assert.ok(offers.every((o) => o.id !== 3));
  // One side only, and bins too small to hold a unit are left out.
  assert.deepEqual(layout(0, 20, 20, 0n, 5n, "spot").map((o) => o.id), [-1]);
  assert.deepEqual(layout(0, 20, 20, 0n, 0n, "curve"), []);
  // A curve puts the most next to the price.
  const c = layout(0, 0, 4, 100n, 0n, "curve");
  assert.deepEqual(c.map((o) => o.x), [40n, 30n, 20n, 10n]);
});

test("a block turned off is left out, and the shape is counted over the rest", () => {
  const skip = new Set([2]);
  assert.deepEqual(reach(0, 2, 3, skip), { up: [1, 3], down: [-1, -2] });
  assert.deepEqual(layout(0, 0, 3, 30n, 0n, "curve", skip), [{ id: 1, x: 20n, y: 0n }, { id: 3, x: 10n, y: 0n }]);
  assert.deepEqual(layout(0, 0, 3, 30n, 0n, "spot", new Set([1, 2, 3])), []);
});

test("blocks are turned on and off one at a time", () => {
  // Off inside the reach: left out. Off outside it, or the active bin: nothing changes.
  let t = toggle(0, 3, 3, new Set(), 2, false);
  assert.deepEqual([t.below, t.above, [...t.skip]], [3, 3, [2]]);
  t = toggle(0, 3, 3, new Set(), 9, false);
  assert.deepEqual([t.below, t.above, [...t.skip]], [3, 3, []]);
  t = toggle(0, 3, 3, new Set(), 0, true);
  assert.deepEqual([t.below, t.above, [...t.skip]], [3, 3, []]);
  // Back on.
  t = toggle(0, 3, 3, new Set([2]), 2, true);
  assert.deepEqual([t.below, t.above, [...t.skip]], [3, 3, []]);
  // On beyond the reach: the reach goes out to it, and the bins passed on the way stay off.
  t = toggle(0, 3, 3, new Set(), -6, true);
  assert.deepEqual([t.below, t.above, [...t.skip].sort((a, b) => a - b)], [6, 3, [-5, -4]]);
  assert.deepEqual(reach(0, t.below, t.above, t.skip).down, [-1, -2, -3, -6]);
});

test("the pool was started in the bin its price falls in", () => {
  assert.equal(binOf(100), 0);
  assert.equal(binOf(100.05), 0);
  assert.equal(binOf(100.15), 1);
  assert.equal(binOf(99.99), -1);
  assert.equal(CONFIG.bin_step_bps, 10);
});
