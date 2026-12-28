import { test } from "node:test";
import assert from "node:assert/strict";
import { add, divide, drop, equal, isEven, least, move, problem, seed } from "../src/mix.ts";
import { divide as toolDivide } from "../../tools/basket.mjs";

const ALL = ["AAPL", "MSFT", "NVDA", "AMZN", "META", "TSLA", "GOOGL"];
const sum = (a) => a.reduce((x, y) => x + y, 0);

test("a mix starts as an equal split of the basket it came from, in whole percents", () => {
  assert.deepEqual(seed(["MSFT", "AMZN", "GOOGL"], ALL), [0, 34, 0, 33, 0, 0, 33]);
  assert.deepEqual(seed(["NVDA", "MSFT", "GOOGL", "META"], ALL), [0, 25, 25, 0, 25, 0, 25]);
  const seven = seed(ALL, ALL);
  assert.equal(sum(seven), 100);
  assert.deepEqual(seven, [15, 15, 14, 14, 14, 14, 14]);
  assert.deepEqual(seed([], ALL), [0, 0, 0, 0, 0, 0, 0]);
});

test("moving one stock moves the others in proportion, and the whole stays 100", () => {
  // 50 / 30 / 20, the first taken to 60: the other two share 40 as 3 to 2.
  assert.deepEqual(move([50, 30, 20], 0, 60), [60, 24, 16]);
  // Taken to nothing: the others take everything, in proportion.
  assert.deepEqual(move([50, 30, 20], 0, 0), [0, 60, 40]);
  // A stock with no share is brought in: the others give way in proportion.
  assert.deepEqual(move([50, 50, 0], 2, 20), [40, 40, 20]);
  // To everything: the others are out.
  assert.deepEqual(move([50, 30, 20], 1, 100), [0, 100, 0]);
  // The only stock taken down: there is no proportion to keep, so the rest is shared equally.
  assert.deepEqual(move([100, 0, 0], 0, 40), [40, 30, 30]);
  // Out of range is the nearest end; a fraction is the nearest percent.
  assert.deepEqual(move([50, 50], 0, 140), [100, 0]);
  assert.deepEqual(move([50, 50], 0, -5), [0, 100]);
  assert.deepEqual(move([50, 50], 0, 33.4), [33, 67]);
  // Whatever is moved, wherever: whole percents that add up.
  let p = seed(ALL, ALL);
  for (let step = 0; step < 400; step++) {
    p = move(p, (step * 5) % 7, (step * 37) % 101);
    assert.equal(sum(p), 100);
    assert.ok(p.every((x) => Number.isInteger(x) && x >= 0 && x <= 100));
  }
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
