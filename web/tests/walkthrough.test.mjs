import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, dollars, initial, unit, hold, FALL, LTV, LIMIT, nvda, sourceGap } from "../src/walkthrough.ts";

const run = (s, types, amount = 200 * unit) => types.reduce((x, type) => advance(x, { type, amount }), s);
const total = (s) => s.cash + s.position + s.escrow + s.escrowShares + s.fees - s.debt;

test("escrow can always be recovered and sources cannot override a hold", () => {
  const pending = advance(initial, { type: "buy", amount: 200 * unit });
  for (const fault of ["gap", "stale", "closed"]) {
    const held = advance(pending, { type: "fault", value: fault });
    assert.ok(hold(held));
    assert.equal(advance(held, { type: "settle" }), held);
    assert.equal(advance(held, { type: "cancel" }).cash, initial.cash);
  }
  for (const n of [NaN, Infinity, 0, -50, 24, 1001]) {
    assert.equal(advance(initial, { type: "buy", amount: n * unit }), initial);
  }
});
test("cash, escrow, shares and fees reconcile through a loan at $100 NAV", () => {
  let s = initial;
  for (const type of ["buy", "settle", "borrow", "repay", "sell", "settle"]) {
    s = advance(s, { type, amount: 200 * unit });
    assert.equal(total(s), initial.cash);
    if (type === "borrow") {
      assert.equal(s.debt, 797600000);
      assert.equal(advance(s, { type: "sell" }), s);
    }
  }
  assert.equal(s.completed, true);
  assert.equal(s.cash, 9988018000);
});
test("a sell queues like a buy, the guard can hold its fill, and cancel keeps the shares", () => {
  const owned = run(initial, ["buy", "settle", "borrow", "repay"]);
  const queued = advance(owned, { type: "sell" });
  assert.equal(queued.position, 0);
  assert.equal(queued.escrowShares, owned.position);
  assert.equal(queued.cash, owned.cash);
  assert.equal(queued.completed, false);
  assert.match(queued.history[0], /^Sell order queued/);
  // placing is never held; only the fill is
  const placedHeld = advance(advance(owned, { type: "fault", value: "gap" }), { type: "sell" });
  assert.equal(placedHeld.escrowShares, owned.position);
  for (const fault of ["gap", "stale", "closed"]) {
    const held = advance(queued, { type: "fault", value: fault });
    assert.equal(advance(held, { type: "settle" }), held);
  }
  const quorumLost = advance(advance(queued, { type: "switch", index: 0 }), { type: "switch", index: 1 });
  assert.equal(advance(quorumLost, { type: "settle" }), quorumLost);
  const kept = advance(queued, { type: "cancel" });
  assert.equal(kept.position, owned.position);
  assert.equal(kept.escrowShares, 0);
  const filled = advance(queued, { type: "settle" });
  assert.match(filled.history[0], /^Sell filled/);
  assert.equal(filled.completed, true);
  // no second order while one is queued
  assert.equal(advance(queued, { type: "buy", amount: 100 * unit }), queued);
  assert.equal(advance(queued, { type: "sell" }), queued);
});
test("the default $100 round trip ends at $999.40 after two 0.3% fees", () => {
  const s = run(initial, ["buy", "settle", "borrow", "repay", "sell", "settle"], 100 * unit);
  assert.equal(s.cash, 9994009000);
  assert.equal(s.fees, 5991000);
  assert.equal(dollars(s.cash), "$999.40");
  assert.equal(dollars(s.fees), "$0.60");
  assert.equal(total(s), initial.cash);
});
test("hold reasons use one duration style", () => {
  for (const fault of ["gap", "stale", "closed"]) assert.doesNotMatch(hold({ ...initial, fault }), /\d+s\b/);
});

test("the loan is optional: skipping goes straight to the sell step", () => {
  const owned = run(initial, ["buy", "settle"]);
  const skipped = advance(owned, { type: "skip" });
  assert.equal(skipped.repaid, true);
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.debt, 0);
  assert.equal(skipped.cash, owned.cash);
  assert.equal(advance(skipped, { type: "borrow" }), skipped);
  assert.equal(advance(initial, { type: "skip" }), initial);
  const sold = run(skipped, ["sell", "settle"]);
  assert.equal(sold.completed, true);
  assert.equal(advance(sold, { type: "buy", amount: 100 * unit }).skipped, false);
});

test("the fall-risk figure and the source gap come from the rules, not from copy", () => {
  // 1 - 40 / 47.5 = 15.8%: the fall that takes a 40% loan to the 47.5% limit.
  assert.equal(LTV, 40);
  assert.equal(LIMIT, 47.5);
  assert.equal(FALL, 16);
  assert.equal(sourceGap(nvda(false)), 0);
  // "Sources disagree": the closest two quotes are 3.8% apart, over any limit the guard has run at.
  assert.ok(sourceGap(nvda(true)) > 3);
  assert.equal(sourceGap(nvda(true)).toFixed(1), "3.8");
});
test("hold reasons speak in minutes and say how many sources are needed", () => {
  assert.equal(hold({ ...initial, fault: "stale" }), "Price 6 min old. Max 5 min.");
  assert.equal(hold({ ...initial, online: [true, false, false] }), "Only 1 of 3 sources live. Need 2.");
  for (const fault of ["gap", "stale", "closed"]) assert.doesNotMatch(hold({ ...initial, fault }), /Limit 300 s|Feed/);
});
test("the activity log names the side of every fill and cancel", () => {
  const filled = run(initial, ["buy", "settle"], 100 * unit);
  assert.match(filled.history[0], /^Buy filled · \$0\.30 fee$/);
  const cancelled = run(initial, ["buy", "cancel"], 100 * unit);
  assert.equal(cancelled.history[0], "Buy cancelled · $100.00 refunded");
  const borrowed = run(initial, ["buy", "settle", "borrow"], 100 * unit);
  assert.equal(borrowed.history[0], "Borrowed · $39.88");
});
