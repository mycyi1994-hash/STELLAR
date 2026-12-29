import assert from "node:assert/strict";
import { test } from "node:test";
import { moodAt } from "../src/mood.ts";

test("the ground follows the market's day in New York", () => {
  const at = (h, d = 2) => moodAt(d, h);
  assert.deepEqual([3.9, 4, 9.4, 9.5, 15.9, 16, 19.9, 20].map((h) => at(h)), ["night", "dawn", "dawn", "day", "day", "dusk", "dusk", "night"]);
});

test("the weekend is shut from Friday 20:00 to Sunday 20:00", () => {
  assert.equal(moodAt(5, 19.9), "dusk");
  assert.equal(moodAt(5, 20), "shut");
  assert.equal(moodAt(6, 12), "shut");
  assert.equal(moodAt(0, 19.9), "shut");
  assert.equal(moodAt(0, 20), "night");
});

test("the contract's calendar, once read, decides: a holiday is shut", () => {
  assert.equal(moodAt(3, 12, true), "shut");
  assert.equal(moodAt(3, 12, false), "day");
});
