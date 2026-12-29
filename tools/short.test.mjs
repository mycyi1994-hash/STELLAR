import assert from "node:assert/strict";
import test from "node:test";
import { shortOf, shortText } from "./short.mjs";

// `fresh` has a bit for each source that can vote: 1 Coinbase, 2 Binance, 4 Arbitrum.
const picks = [{ fresh: 3 }, { fresh: 1 }, { fresh: 7 }, { fresh: 0 }, { fresh: 5 }];
const names = ["AAPL", "MSFT", "NVDA", "META", "TSLA"];

test("a stock is short of sources when fewer than two can vote on it", () => {
  assert.deepEqual(shortOf(names, picks), ["MSFT", "META"]);
  assert.deepEqual(shortOf(names, []), []);
});

test("the line names the source left, and Binance's volume only when that is why", () => {
  assert.equal(shortText("MSFT", picks[1], { usd: 91.4, floor: 250 }), "MSFT: only Coinbase has a current price. Binance traded $91 of it in the last hour, under the $250 it takes to count");
  assert.equal(shortText("MSFT", picks[1], { usd: 900, floor: 250 }), "MSFT: only Coinbase has a current price");
  assert.equal(shortText("META", picks[3]), "META: no source has a current price");
  // Binance votes: its volume is not the reason.
  assert.equal(shortText("AAPL", { fresh: 2 }, { usd: 91, floor: 250 }), "AAPL: only Binance has a current price");
});
