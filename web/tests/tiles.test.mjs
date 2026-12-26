import { test } from "node:test";
import assert from "node:assert/strict";
import { floored, heat, moved, tileShares, tileTree } from "../src/tiles.ts";

const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const items = (ws) => ws.map((w, i) => ({ item: i, w }));

test("every item is drawn once, at its share of the whole", () => {
  for (const ws of [[1], [3, 1], [1, 1, 1], [1, 1, 1, 1, 1, 1, 1], [92, 5, 2, 1], [28, 35, 10, 27], [5, 5, 5, 80, 5]]) {
    const total = ws.reduce((a, b) => a + b, 0);
    const got = tileShares(tileTree(items(ws)));
    assert.equal(got.length, ws.length, `${ws}`);
    assert.deepEqual(got.map((x) => x.leaf).sort((a, b) => a - b), ws.map((_, i) => i));
    for (const { leaf, share } of got) assert.ok(close(share, ws[leaf] / total), `${ws}: item ${leaf} at ${share}`);
    assert.ok(close(got.reduce((a, x) => a + x.share, 0), 1));
  }
});

test("the first split keeps the largest items within half of the whole, and alternates direction", () => {
  // Seven equal items: three on one side, four on the other; each side then split the other way.
  const t = tileTree(items([1, 1, 1, 1, 1, 1, 1]), "row");
  assert.equal(t.dir, "row");
  assert.equal(t.a.w, 3);
  assert.equal(t.b.w, 4);
  assert.equal(t.a.dir, "col");
  assert.equal(t.b.dir, "col");
  // One item far larger than the rest stands alone beside them.
  const big = tileTree(items([92, 5, 2, 1]), "row");
  assert.equal(big.a.leaf, 0);
  assert.equal(big.b.w, 8);
  // A narrow map starts by stacking.
  assert.equal(tileTree(items([1, 1]), "col").dir, "col");
});

test("nothing to draw gives no map, and items of no weight are left out", () => {
  assert.equal(tileTree([]), null);
  assert.equal(tileTree(items([0, 0])), null);
  assert.deepEqual(tileShares(tileTree(items([0, 4, 0]))).map((x) => x.leaf), [1]);
});

test("a floor keeps the smallest tile readable without touching the larger ones", () => {
  assert.deepEqual(floored([92, 5, 2, 1], 0.08), [92, 8, 8, 8]);
  assert.deepEqual(floored([50, 50], 0.08), [50, 50]);
  assert.deepEqual(floored([0, 0, 0], 0.08), [1, 1, 1]);
});

test("a line's move is its last price over its first; the tint grows with it and stops at ten percent", () => {
  assert.equal(moved(undefined), null);
  assert.equal(moved([100]), null);
  assert.equal(moved([0, 5]), null);
  assert.ok(close(moved([100, 90, 105]), 5));
  assert.ok(close(moved([200, 190]), -5));
  assert.equal(heat(null), 0);
  assert.equal(heat(0), 10);
  assert.equal(heat(5), 22);
  assert.equal(heat(-5), 22);
  assert.equal(heat(10), 34);
  assert.equal(heat(-40), 34);
});
