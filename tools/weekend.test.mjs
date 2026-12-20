import assert from "node:assert/strict";
import { test } from "node:test";
import { weekendMove, weekends } from "./weekend.mjs";

test("the recorded window holds one weekend: Fri 4 Dec 20:00 to Sun 6 Dec 20:00 New York", () => {
  const from = Date.parse("2026-11-30T01:00:00Z") / 1000;
  const to = Date.parse("2026-12-12T01:00:00Z") / 1000;
  assert.deepEqual(weekends(from, to), [[Date.parse("2026-12-05T01:00:00Z") / 1000, Date.parse("2026-12-07T01:00:00Z") / 1000]]);
});

test("a weekend move is the last round before the close against the first after the reopen", () => {
  const series = {
    A: [{ updatedAt: 90, answer: "100" }, { updatedAt: 100, answer: "200" }, { updatedAt: 300, answer: "220" }, { updatedAt: 400, answer: "1" }],
    B: [{ updatedAt: 50, answer: "100" }, { updatedAt: 350, answer: "90" }],
  };
  const m = weekendMove(series, 200, 300);
  assert.ok(Math.abs(m.stocks.A - 0.1) < 1e-12);
  assert.ok(Math.abs(m.stocks.B + 0.1) < 1e-12);
  assert.ok(Math.abs(m.index) < 1e-12);
});
