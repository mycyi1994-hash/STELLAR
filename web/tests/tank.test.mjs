import { test } from "node:test";
import assert from "node:assert/strict";
import { deep, heights, onWhite } from "../src/tankModel.ts";

const sum = (a) => a.reduce((x, y) => x + y, 0);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ${b}`);

test("layers stand as tall as their shares", () => {
  assert.deepEqual(heights([], 500, 24), []);
  assert.deepEqual(heights([50, 30, 20], 500, 24), [250, 150, 100]);
  assert.deepEqual(heights([100], 500, 24), [500]);
});

test("a thin one can still be read, and the order of size is kept", () => {
  const h = heights([89, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 500, 24);
  near(sum(h), 500);
  near(h[0], 500 - 11 * 24);
  for (let k = 0; k < 300; k++) {
    const shares = Array.from({ length: 1 + (k % 12) }, (_, i) => 1 + ((k * 31 + i * 17) % 40));
    const room = 180 + (k % 5) * 90, got = heights(shares, room, 24);
    near(sum(got), room);
    for (let i = 0; i < got.length; i++) { assert.ok(got[i] >= Math.min(24, room / got.length) - 1e-6); for (let j = 0; j < got.length; j++) if (shares[i] > shares[j]) assert.ok(got[i] >= got[j] - 1e-6); }
  }
});

test("white can be read on every layer", () => {
  for (const c of ["#e5ab00", "#f7931a", "#76b900", "#1d1f24", "#627eea"]) assert.ok(onWhite(deep(c)) >= 2.45, c);
  assert.equal(deep("#627eea"), "#627eea");
});
