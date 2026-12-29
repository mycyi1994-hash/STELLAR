import test from "node:test";
import assert from "node:assert/strict";
import { borrowAsks, limitOf, noPriceReason, repayAsks, roomToFall, unpriced, worthOf } from "../src/borrowDesk.ts";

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

test("a token the pool has no price for backs nothing, and stops the loan it is part of", () => {
  // The vault's last price is still there to show; the pool's oracle has none.
  const dark = { ...nvda, priced: false };
  const lit = { ...mag, priced: true };
  // In the wallet and not picked: it is not part of the loan, and the rest borrows.
  assert.deepEqual(unpriced([dark, lit], new Set(["MAG7"])), []);
  assert.equal(limitOf([dark, lit], new Set(["MAG7"]), L), 1_900_000_000n); // $400 x 0.475
  // Picked: the pool would be asked to price it, and refuses the whole loan.
  assert.deepEqual(unpriced([dark, lit], new Set(["NVDA", "MAG7"])).map((s) => s.key), ["NVDA"]);
  assert.equal(limitOf([dark, lit], new Set(["NVDA", "MAG7"]), L), 1_900_000_000n);
  // Posted already: it stops the loan whatever is picked.
  assert.deepEqual(unpriced([{ ...dark, wallet: 0n, posted: 1n * D }, lit], new Set()).map((s) => s.key), ["NVDA"]);
  // Picked with nothing of it in the wallet: nothing would be posted, so nothing is asked.
  assert.deepEqual(unpriced([{ ...dark, wallet: 0n }, lit], new Set(["NVDA"])), []);
  // A token whose price was never read as missing counts as before.
  assert.deepEqual(unpriced([nvda, mag], new Set(["NVDA", "MAG7"])), []);
  // The other way round: the index has no price, and a stock of its own that has one still borrows.
  assert.deepEqual(unpriced([{ ...mag, posted: 0n, priced: false }, { ...nvda, priced: true }], new Set(["NVDA"])), []);
  assert.equal(limitOf([{ ...mag, posted: 0n, priced: false }, { ...nvda, priced: true }], new Set(["NVDA"]), L), 950_000_000n); // $200 x 0.475
});

test("the button says which price is missing, and when the market opens while it is shut", () => {
  const name = (key) => ({ NVDA: "NVIDIA", MAG7: "Magnificent 7" })[key];
  const dark = { ...nvda, priced: false };
  const lit = { ...mag, priced: true };
  // Everything asked of the pool has a price.
  assert.equal(noPriceReason([nvda, mag], new Set(["NVDA", "MAG7"]), name, null), null);
  assert.equal(noPriceReason([dark, lit], new Set(["MAG7"]), name, null), null);
  // One token of the loan has none: it is named, so that it can be left out.
  assert.equal(noPriceReason([dark, lit], new Set(["NVDA", "MAG7"]), name, null), "No NVIDIA price now");
  // Several have none.
  assert.equal(noPriceReason([dark, { ...lit, priced: false }], new Set(["NVDA", "MAG7"]), name, null), "Some have no price now");
  // The market is shut: every stock is without a price, and the button says when that ends.
  assert.equal(noPriceReason([dark, { ...lit, priced: false }], new Set(["NVDA", "MAG7"]), name, "Sunday 20:00"), "Opens Sunday 20:00");
  // Nothing picked and nothing of the account's priced: still not "over the limit".
  assert.equal(noPriceReason([dark], new Set(), name, null), "Waiting for a price");
  assert.equal(noPriceReason([dark], new Set(), name, "Monday 09:30"), "Opens Monday 09:30");
  // Tokens the account does not have are not its business.
  assert.equal(noPriceReason([{ ...dark, wallet: 0n }, lit], new Set(["NVDA", "MAG7"]), name, null), null);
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
