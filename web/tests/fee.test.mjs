import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_FEE, offer, tooDear } from "../src/fee.ts";

const XLM = 10_000_000n;

test("a simulated fee is offered half as much again", () => {
  assert.equal(offer(100n * XLM), 150n * XLM);
  assert.equal(offer(0n), 0n);
});

test("the margin shrinks to what the fee field still holds, and never below the simulated fee", () => {
  // 22 Dec 2026, 18:24 UTC: a new loan on Blend simulated at 286.9 XLM; half as much again is 430.35.
  const loan = 2_869_019_801n;
  assert.ok((loan * 3n) / 2n > MAX_FEE);
  assert.equal(offer(loan), MAX_FEE - XLM);
  assert.ok(offer(loan) >= loan);
  assert.equal(offer(MAX_FEE - XLM), MAX_FEE - XLM);
});

test("a simulated fee past the field goes as it is, for the SDK to refuse", () => {
  assert.equal(offer(MAX_FEE), MAX_FEE);
  assert.equal(offer(500n * XLM), 500n * XLM);
});

test("the SDK's refusal is said in XLM, and no other error is taken for it", () => {
  const sdk = "Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 4303529702.";
  assert.equal(tooDear(sdk), "Testnet asks 431 XLM to store this. One transaction can pay 429 at most, so nothing was sent.");
  assert.equal(tooDear(`Error: ${sdk}\n    at build`), tooDear(sdk));
  assert.equal(tooDear("Error(Contract, #9)"), null);
  assert.equal(tooDear("Failed to fetch"), null);
});
