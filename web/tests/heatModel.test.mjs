import assert from "node:assert/strict";
import { test } from "node:test";
import { tiled } from "../src/heatModel.ts";

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test("the cells fill the rectangle, each by its size, inside it and over no other", () => {
  const sizes = [40, 22, 13, 9, 7, 5, 2, 1, 1], W = 900, H = 420;
  const cells = tiled(sizes, W, H);
  assert.equal(cells.length, sizes.length);
  const sum = sizes.reduce((a, b) => a + b, 0);
  cells.forEach((c, i) => {
    near(c.w * c.h, (sizes[i] / sum) * W * H, 1e-3);
    assert.ok(c.x >= -1e-6 && c.y >= -1e-6 && c.x + c.w <= W + 1e-6 && c.y + c.h <= H + 1e-6);
    for (const d of cells.slice(i + 1)) {
      const over = Math.max(0, Math.min(c.x + c.w, d.x + d.w) - Math.max(c.x, d.x)) * Math.max(0, Math.min(c.y + c.h, d.y + d.h) - Math.max(c.y, d.y));
      near(over, 0, 1e-3);
    }
  });
});

test("no cell of like sizes is a sliver, on a wide page or a tall one", () => {
  for (const [w, h] of [[900, 420], [340, 700]]) for (const c of tiled(Array(30).fill(1), w, h)) assert.ok(Math.max(c.w / c.h, c.h / c.w) < 2.6, `${c.w} by ${c.h}`);
});

test("nothing to draw is nothing", () => {
  assert.deepEqual(tiled([], 100, 100), []);
  assert.deepEqual(tiled([0, 0], 100, 100), []);
  assert.deepEqual(tiled([1], 0, 100), []);
});
