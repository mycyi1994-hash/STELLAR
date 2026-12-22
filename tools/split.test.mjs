// The split tool refuses, before it costs a fee, what the guard would refuse: a ratio whose step from
// the one in force is not one a split makes (contracts/guard: `a_split`, MAX_SPLIT).
import assert from "node:assert/strict";
import { test } from "node:test";
import { aSplit, MAX_SPLIT, ratio, SPLIT_WINDOW } from "./split.mjs";

test("a ratio is two whole numbers", () => {
  assert.deepEqual(ratio("4/1"), { n: 4, d: 1 });
  assert.deepEqual(ratio(), { n: 1, d: 1 });
  for (const bad of ["4", "4/0", "0/1", "1.5/1", "4:1", ""]) assert.throws(() => ratio(bad), /two whole numbers/);
});

test("a ratio changes by the step a split makes", () => {
  const one = ratio("1/1");
  for (const split of ["3/2", "2/3", "2/1", "1/10", "7/1", "20/1", "1/20", "4/2"]) assert.ok(aSplit(ratio(split), one), split);
  // Small steps, steps just off a split, and more than twenty for one.
  for (const not of ["1/1", "2/2", "1009/1000", "11/10", "5/4", "10/7", "51/25", "5/2", "41/2", "21/1", "1/21", "50/1"]) assert.ok(!aSplit(ratio(not), one), not);
  // From a ratio already in force the step counts: a three-for-one after a two-for-one is 6/1.
  assert.ok(aSplit(ratio("6/1"), ratio("2/1")));
  assert.ok(aSplit(ratio("9/4"), ratio("3/2")));
  assert.ok(!aSplit(ratio("5/2"), ratio("2/1")));
  assert.equal(MAX_SPLIT, 20);
});

test("an announcement can be applied for a week from its day", () => assert.equal(SPLIT_WINDOW, 7 * 86400));
