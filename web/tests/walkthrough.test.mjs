import { test } from "node:test";
import assert from "node:assert/strict";
import { advance, initial, unit, hold } from "../src/walkthrough.ts";

test("escrow can always be recovered and signers cannot override a hold", () => {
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
  for (const type of ["buy", "settle", "borrow", "repay", "sell"]) {
    s = advance(s, { type, amount: 200 * unit });
    assert.equal(s.cash + s.position + s.escrow + s.fees - s.debt, initial.cash);
    if (type === "borrow") {
      assert.equal(s.debt, 797600000);
      assert.equal(advance(s, { type: "sell" }), s);
    }
  }
  assert.equal(s.completed, true);
  assert.equal(s.cash, 9988018000);
});
