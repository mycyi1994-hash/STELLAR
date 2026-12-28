import { test } from "node:test";
import assert from "node:assert/strict";
import { BID, MAX_FEE, offer, rentFor, rentPerKb, tooDear } from "./fee.mjs";

const XLM = 10_000_000n;
// Testnet's settings on 22 Dec 2026 (ledger 6388102).
const testnet = { target: 7_000_000_000n, low: -17_000n, high: 10_000n, growth: 5000n };

test("the margin is half as much again, shrinks to what the fee field holds, and never goes under the simulated fee", () => {
  assert.equal(offer(100n * XLM), 150n * XLM);
  assert.equal(offer(2_869_019_801n), MAX_FEE - XLM);
  assert.equal(offer(MAX_FEE - XLM), MAX_FEE - XLM);
  assert.equal(offer(500n * XLM), 500n * XLM);
});

test("the SDK's refusal is said in XLM, and no other error is taken for it", () => {
  const sdk = "Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 4303529702.";
  assert.match(tooDear(sdk), /^Testnet asks 431 XLM to store this\./);
  assert.equal(tooDear(new Error("HostError: Error(Contract, #9)").message), null);
});

test("rent runs from low to high up to the target, and climbs without a ceiling past it", () => {
  assert.equal(rentPerKb({ ...testnet, size: 0n }), 1000n); // the protocol's floor
  assert.equal(rentPerKb({ ...testnet, size: 3_500_000_000n }), 1000n); // -17,000 + 13,500 is under the floor
  assert.equal(rentPerKb({ ...testnet, size: 6_999_999_999n }), 10_000n);
  assert.equal(rentPerKb({ ...testnet, size: 7_000_000_000n }), 10_000n);
  // 22 Dec 2026, 18:29 UTC: the state averaged 7.227 GB, 3.2% over the target.
  assert.equal(rentPerKb({ ...testnet, size: 7_227_000_000n }), 4_387_858n);
  // each further megabyte adds about 19,286 stroops per kB
  assert.equal(rentPerKb({ ...testnet, size: 7_228_000_000n }) - rentPerKb({ ...testnet, size: 7_227_000_000n }), 19_285n);
});

test("a kilobyte kept the shortest time a contract entry is kept", () => {
  // 120,960 ledgers (7 days) at 4,387,858 stroops per kB, denominator 1215: 43.7 XLM, where 10,000 gives 0.1
  assert.equal(rentFor(1024n, 120_960n, 4_387_858n, 1215n), 436_835_641n);
  assert.equal(rentFor(1024n, 120_960n, 10_000n, 1215n), 995_556n);
});

test("our bid to be included is over the least there is and inside the room kept for it", () => {
  assert.ok(Number(BID) > 100 && BigInt(BID) <= 10_000_000n);
  // The largest resource fee offered with a margin still leaves room for it.
  assert.ok(offer(MAX_FEE - 10_000_000n) + BigInt(BID) <= MAX_FEE);
});
