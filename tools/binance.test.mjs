import test from "node:test";
import assert from "node:assert/strict";
import { BINANCE_LAST_NAME, BINANCE_NAME, binanceMode, postFrom } from "./binance.mjs";

const T0 = 1_797_771_600_000; // a minute boundary, ms
// A one-minute kline as Binance returns it: [open, o, h, l, close, vol, closeTime, quoteVol, trades, ...].
const k = (i, close, trades = 3) => [T0 + i * 60_000, "1", "1", "1", String(close), "1", T0 + i * 60_000 + 59_999, "1", trades];
const usd = (n) => BigInt(Math.round(n * 1e8));
const NOW = T0 + 30 * 60_000;

test("one trade far off does not move the median", () => {
  const klines = [k(0, 100), k(1, 100.2), k(2, 99.9), k(3, 100.1), k(4, 130), k(5, 0, 0)];
  const p = postFrom(klines, NOW);
  assert.equal(p.price, usd(100.1));
  assert.equal(p.round, BigInt(T0 + 4 * 60_000)); // the newest traded candle, the outlier's
  assert.equal(p.sourceTime, BigInt(Math.floor((T0 + 4 * 60_000 + 59_999) / 1000)));
  assert.equal(p.minutes, 5);
  assert.equal(postFrom(klines, NOW, "last").price, usd(130)); // the old rule takes it
});

test("three off minutes out of five move it; minutes without trades are skipped", () => {
  const klines = [k(0, 100), k(1, 100), k(2, 120), k(3, 0, 0), k(4, 121), k(5, 0, 0), k(6, 122)];
  assert.equal(postFrom(klines, NOW).price, usd(120));
});

test("only the last five traded minutes count, within three hours of the newest", () => {
  const many = [k(0, 50), k(1, 50), k(2, 50), k(3, 101), k(4, 102), k(5, 103), k(6, 104), k(7, 105)];
  assert.equal(postFrom(many, NOW).price, usd(103));
  const gap = [k(0, 50), k(1, 50), k(185, 101), k(186, 102)];
  const p = postFrom(gap, T0 + 200 * 60_000);
  assert.equal(p.minutes, 2);
  assert.equal(p.price, usd(101)); // the lower middle of two
});

test("an unclosed candle and an empty list give no post", () => {
  assert.equal(postFrom([k(0, 100)], T0 + 30_000), null);
  assert.equal(postFrom([], NOW), null);
  assert.equal(postFrom([k(0, 100, 0)], NOW), null);
});

test("the relay's label names its rule", () => {
  assert.equal(binanceMode(BINANCE_NAME), "median");
  assert.equal(binanceMode(BINANCE_LAST_NAME), "last");
  assert.throws(() => binanceMode("Chainlink"), /not a Binance relay label/);
});
