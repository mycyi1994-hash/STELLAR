import { test } from "node:test";
import assert from "node:assert/strict";
import { add, divide, drop, equal, isEven, least, mover, problem, share } from "../src/mix.ts";
import { divide as toolDivide } from "../../tools/basket.mjs";

const sum = (a) => a.reduce((x, y) => x + y, 0);

test("a mix starts as an equal split, in whole percents", () => {
  assert.deepEqual(equal(3), [34, 33, 33]);
  assert.deepEqual(equal(7), [15, 15, 14, 14, 14, 14, 14]);
  assert.equal(sum(equal(12)), 100);
  assert.deepEqual(equal(0), []);
});

test("changing one share takes from the others in proportion, and never empties one", () => {
  assert.deepEqual(share([50, 30, 20], 0, 60), [60, 24, 16]);
  // The rest keep a percent at least, and so does the one that is changed.
  assert.deepEqual(share([50, 30, 20], 1, 100), [1, 98, 1]);
  assert.deepEqual(share([50, 50], 0, -5), [1, 99]);
  assert.deepEqual(share([50, 50], 0, 33.4), [33, 67]);
  assert.deepEqual(share([100], 0, 40), [100]);
  let p = equal(12);
  for (let step = 0; step < 400; step++) {
    p = share(p, (step * 5) % 12, (step * 37) % 101);
    assert.equal(p.reduce((a, b) => a + b, 0), 100);
    assert.ok(p.every((v) => Number.isInteger(v) && v >= 1), p.join(" "));
  }
});

test("moved step by step, it ends where one move would have", () => {
  const move = mover();
  let p = [25, 25, 25, 25];
  for (let v = 24; v >= 10; v--) p = move("a", p, 3, v);
  assert.deepEqual(p, [30, 30, 30, 10]);
  for (let v = 11; v <= 25; v++) p = move("a", p, 3, v);
  assert.deepEqual(p, [25, 25, 25, 25]);
  // Another one, or shares changed elsewhere, start from what is there.
  p = move("a", move("a", p, 3, 40), 0, 10);
  assert.equal(sum(p), 100);
  assert.deepEqual(move("a", [50, 30, 20], 0, 60), [60, 24, 16]);
});

test("a mix is two stocks or more that add up to the whole", () => {
  assert.equal(problem([50, 50, 0]), null);
  assert.equal(problem([100, 0, 0]), "Pick 2 or more");
  assert.equal(problem([50, 40, 0]), "Shares must add up to 100%");
});

test("a buy is divided as the contract divides it, and adds up to the stroop", () => {
  assert.deepEqual(divide(500_000_000n, [4000, 3500, 2500]), [200_000_000n, 175_000_000n, 125_000_000n]);
  // Thirds of $100.0000001: what rounding leaves goes to the first.
  assert.deepEqual(divide(1_000_000_001n, [3333, 3333, 3334]), [333_300_001n, 333_300_000n, 333_400_000n]);
  for (const usd of [1n, 10_000_000n, 123_456_789n, 700_000_000n]) {
    for (const bps of [[5000, 5000], [1428, 1428, 1428, 1429, 1429, 1429, 1429], [9900, 100]]) {
      const parts = divide(usd, bps);
      assert.equal(parts.reduce((a, b) => a + b, 0n), usd);
      // The script that ran it on testnet divides the same way.
      assert.deepEqual(parts, toolDivide(usd, bps));
    }
  }
});

test("the least a buy can be gives every stock its dollar", () => {
  // A fifth is the smallest part: $5.
  assert.equal(least([5000, 3000, 2000]), 50_000_000n);
  // 1%: $100.
  assert.equal(least([9900, 100]), 1_000_000_000n);
  // Sevenths: a part of 14.28% reaches $1 at $7.01 (rounded up to the cent).
  const seven = [1428, 1428, 1428, 1429, 1429, 1429, 1429];
  const usd = least(seven);
  assert.equal(usd, 70_100_000n);
  assert.ok(divide(usd, seven).every((p) => p >= 10_000_000n));
  assert.ok(divide(usd - 100_000n, seven).some((p) => p < 10_000_000n));
  assert.equal(least([]), 0n);
});

test("a stock added or taken out leaves the shares at 100, and equal ones equal", () => {
  let p = [];
  for (let n = 1; n <= 12; n++) {
    p = add(p);
    assert.deepEqual(p, equal(n));
    assert.equal(p.reduce((a, b) => a + b, 0), 100);
    assert.ok(isEven(p));
  }
  for (let n = 11; n >= 1; n--) assert.deepEqual((p = drop(p, 3 % p.length)), equal(n));
  assert.deepEqual(drop([100], 0), []);
  // Shares one chose keep their proportions: 60 and 40 make room for a third, and take its place back.
  const three = add([60, 40]);
  assert.deepEqual(three, [40, 27, 33]);
  assert.deepEqual(drop(three, 2), [60, 40]);
  // What is left was all at zero: it cannot be kept in proportion, so it is shared equally.
  assert.deepEqual(drop([100, 0, 0], 0), [50, 50]);
});
