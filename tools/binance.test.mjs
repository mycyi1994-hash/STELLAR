import test from "node:test";
import assert from "node:assert/strict";
import { hourEnd, postFrom, tradedIn } from "./binance.mjs";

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

test("after a reopening the median takes nothing from the closure", () => {
  const open = Date.UTC(2026, 11, 21, 1, 0); // Sunday 20 Dec, 20:00 New York
  const c = (min, close, trades = 3) => [open + min * 60_000, "1", "1", "1", String(close), "1", open + min * 60_000 + 59_999, "1", trades];
  const weekend = [c(-90, 90), c(-40, 90), c(-12, 91), c(-2, 91)];
  const at = (klines) => postFrom(klines, open + 60 * 60_000);
  // Still closed: the weekend's own median, as before.
  assert.equal(at(weekend).price, usd(90));
  // One, then two traded minutes of the new session, then five.
  assert.deepEqual([at([...weekend, c(0, 100)]).price, at([...weekend, c(0, 100)]).minutes], [usd(100), 1]);
  assert.deepEqual([at([...weekend, c(0, 100), c(3, 101)]).price, at([...weekend, c(0, 100), c(3, 101)]).minutes], [usd(100), 2]);
  assert.equal(at([...weekend, c(0, 100), c(3, 101), c(4, 102), c(6, 103), c(9, 104)]).price, usd(102));
});

test("09:30 and 16:00 New York do not cut the window: the session runs on", () => {
  for (const [h, m] of [[14, 30], [21, 0], [1, 0]]) {
    const t = Date.UTC(2026, 11, 22, h, m);
    const c = (min, close) => [t + min * 60_000, "1", "1", "1", String(close), "1", t + min * 60_000 + 59_999, "1", 3];
    assert.equal(postFrom([c(-4, 1), c(-3, 2), c(-2, 3), c(-1, 4), c(0, 5)], t + 120_000).minutes, 5);
  }
});

test("the dollars of the hour are the sixty minutes before its end, no more", () => {
  // [open, o, h, l, close, vol, closeTime, quoteVol, trades]
  const c = (i, usd) => [T0 + i * 60_000, "1", "1", "1", "1", "1", T0 + i * 60_000 + 59_999, usd, 1];
  const until = T0 / 1000 + 60 * 60;
  const klines = [c(-1, "999.5"), c(0, "100.25"), c(30, "0.00000001"), c(59, "200"), c(60, "5000")];
  assert.equal(tradedIn(klines, until), 30_025_000_001n); // minutes 0, 30 and 59
  assert.equal(tradedIn([], until), 0n);
  assert.equal(tradedIn(klines, until + 60), 520_000_000_001n); // a minute later: 0 left, 60 came in
});

test("the hour ends on a whole minute the ledger has passed", () => {
  assert.equal(hourEnd(T0 + 14_999), T0 / 1000 - 60);
  assert.equal(hourEnd(T0 + 15_000), T0 / 1000);
  assert.equal(hourEnd(T0 + 74_999), T0 / 1000);
});
