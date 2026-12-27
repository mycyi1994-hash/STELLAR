import test from "node:test";
import assert from "node:assert/strict";
import { borrowAsks, limitOf, repayAsks, roomToFall, worthOf } from "../src/borrowDesk.ts";

const D = 10_000_000n;
const nvda = { key: "NVDA", token: "CNVDA", wallet: 2n * D, posted: 0n, price: 100n * 100_000_000n, cFactor: 5_000_000 };
const mag = { key: "MAG7", token: "CMAG", wallet: 1n * D, posted: 3n * D, price: 100n * 100_000_000n, cFactor: 5_000_000 };
const L = 9_500_000;

test("the limit counts what is posted, and what is in the wallet only of the tokens picked", () => {
  assert.equal(worthOf(nvda, nvda.wallet), 200n * D);
  assert.equal(limitOf([nvda, mag], new Set(), L), 1_425_000_000n); // $300 x 0.475
  assert.equal(limitOf([nvda, mag], new Set(["NVDA"]), L), 2_375_000_000n); // $500 x 0.475
  assert.equal(limitOf([nvda, mag], new Set(["NVDA", "MAG7"]), L), 2_850_000_000n);
  assert.equal(limitOf([], new Set(["NVDA"]), L), 0n);
});

test("how far the tokens can fall before the loan is sold off", () => {
  assert.equal(roomToFall(0n, 100n * D), null);
  assert.equal(roomToFall(50n * D, 100n * D), 0.5);
  assert.equal(roomToFall(120n * D, 100n * D), 0);
  assert.equal(roomToFall(1n, 0n), 0);
});

test("a loan posts the wallet's part of the tokens picked, then borrows", () => {
  assert.deepEqual(borrowAsks([nvda, mag, { ...nvda, key: "AAPL", token: "CAAPL", wallet: 0n }], new Set(["NVDA", "AAPL"]), "CUSD", 40n * D), [
    { request_type: 2, address: "CNVDA", amount: 2n * D },
    { request_type: 4, address: "CUSD", amount: 40n * D },
  ]);
});

test("paying part back takes nothing home; paying all offers a little over and takes every token", () => {
  assert.deepEqual(repayAsks([nvda, mag], "CUSD", 1_000n * D, 10n * D, false), [{ request_type: 5, address: "CUSD", amount: 10n * D }]);
  assert.deepEqual(repayAsks([nvda, mag], "CUSD", 1_000n * D, 0n, false), []);
  const all = repayAsks([nvda, mag], "CUSD", 1_000n * D, 0n, true);
  assert.deepEqual(all.map((x) => [x.request_type, x.address]), [[5, "CUSD"], [3, "CMAG"]]);
  assert.ok(all[0].amount > 1_000n * D && all[1].amount > mag.posted);
  // Nothing owed, tokens still posted: they come home.
  assert.deepEqual(repayAsks([mag], "CUSD", 0n, 0n, true).map((x) => x.request_type), [3]);
});
