// The same cases as contracts/guard/src/test.rs: the chart must follow the contract's rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { vote } from "../src/vote.ts";

test("one vote is no price", () => {
  assert.equal(vote([100, null, null], 100, 200).reason, 5);
  assert.equal(vote([null, 100, null], 100, 200).reason, 5);
});
test("two votes: the signed one is the price if they agree", () => {
  assert.deepEqual(vote([100, 100.5, null], 100, 200), { reason: 0, gap: 49, price: 100 });
  assert.equal(vote([100, 110, null], 100, 200).reason, 9);
  assert.equal(vote([null, 100.5, 100], 100, 200).price, 100);
});
test("three votes: one signed source that is wrong is outvoted", () => {
  assert.equal(vote([101.5, 100, 100.1], 100, 200).price, 100.1);
  assert.equal(vote([100.1, 100, 101.5], 100, 200).price, 100.1);
});
test("one source more than 2% away stops the price, whichever it is", () => {
  assert.deepEqual(vote([100, 80, 100], 100, 200), { reason: 9, gap: 2000, price: null }); // a halted stock
  assert.equal(vote([110, 100, 100], 100, 200).reason, 9);
  assert.equal(vote([100, 100, 10], 100, 200).reason, 9); // a split
  assert.equal(vote([100, 98, 100], 100, 200).price, 100);
});
test("Binance is never the price, even in the middle", () => {
  assert.equal(vote([100, 100.4, 101], 100, 200).price, 100);
  assert.equal(vote([99, 100.4, 100.6], 100, 200).price, 100.6);
});
test("three that all disagree give no price", () => assert.equal(vote([100, 105, 95], 100, 200).reason, 9));
