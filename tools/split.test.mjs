// The split tool refuses, before it costs a fee, what the guard would refuse: a ratio that is not a
// split's worth from the one in force (contracts/guard: SPLIT_BPS, over 30% of the larger).
import assert from "node:assert/strict";
import { test } from "node:test";
import { far, ratio, SPLIT_WINDOW } from "./split.mjs";

test("a ratio is two whole numbers", () => {
  assert.deepEqual(ratio("4/1"), { n: 4, d: 1 });
  assert.deepEqual(ratio(), { n: 1, d: 1 });
  for (const bad of ["4", "4/0", "0/1", "1.5/1", "4:1", ""]) assert.throws(() => ratio(bad), /two whole numbers/);
});

test("three for two is the least a ratio changes by", () => {
  const one = ratio("1/1");
  for (const split of ["3/2", "2/3", "2/1", "1/10", "20/1"]) assert.ok(far(ratio(split), one), split);
  for (const small of ["1/1", "2/2", "1009/1000", "11/10", "5/4", "10/7", "7/10"]) assert.ok(!far(ratio(small), one), small);
  // From a ratio already in force: a three-for-one after a two-for-one is 6/1.
  assert.ok(far(ratio("6/1"), ratio("2/1")));
  assert.ok(!far(ratio("5/2"), ratio("2/1")));
});

test("an announcement can be applied for a week from its day", () => assert.equal(SPLIT_WINDOW, 7 * 86400));
