import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  binancePath,
  closures,
  compare,
  dateDay,
  instant,
  isEarlyClose,
  isHoliday,
  median,
  proxyClosures,
  proxySummary,
  quantile,
  reopenGap,
  summarize,
  weekday, worstNights } from "./closures.mjs";

const T = (s) => Date.parse(s) / 1000;
const iso = (t) => new Date(t * 1000).toISOString();

/** A (y, m, d) list from contracts/session/src/xnys.rs (generated from exchange_calendars). */
function xnys(name) {
  const src = readFileSync(new URL("../contracts/session/src/xnys.rs", import.meta.url), "utf8");
  const body = new RegExp(`pub const ${name}: [^=]+= \\[([\\s\\S]*?)\\];`).exec(src)[1];
  return new Set([...body.matchAll(/\((\d+), (\d+), (\d+)\)/g)].map(([, y, m, d]) => dateDay(+y, +m, +d)));
}

test("the holiday and early-close rules match exchange_calendars (XNYS) every day of 2026 to 2035", () => {
  const holidays = xnys("HOLIDAYS");
  const early = xnys("EARLY_CLOSES");
  assert.equal(holidays.size, 98);
  assert.equal(early.size, 21);
  for (let d = dateDay(2026, 1, 1); d < dateDay(2036, 1, 1); d++) {
    const weekdayOnly = weekday(d) !== 0 && weekday(d) !== 6;
    assert.equal(weekdayOnly && isHoliday(d), holidays.has(d), `holiday ${iso(d * 86400)}`);
    assert.equal(weekdayOnly && isEarlyClose(d), early.has(d), `early close ${iso(d * 86400)}`);
  }
});

test("New York time follows daylight saving: 20:00 is 00:00 UTC in summer and 01:00 UTC in winter", () => {
  assert.equal(iso(instant(dateDay(2026, 10, 30), 20 * 60)), "2026-10-31T00:00:00.000Z");
  assert.equal(iso(instant(dateDay(2026, 11, 1), 20 * 60)), "2026-11-02T01:00:00.000Z");
  assert.equal(iso(instant(dateDay(2026, 3, 8), 20 * 60)), "2026-03-09T00:00:00.000Z");
});

test("the closures from 5 Aug to 20 Dec 2026: 19 weekends (one with Labor Day, one after an early close) and Thanksgiving", () => {
  const cs = closures(T("2026-08-05T21:21:57Z"), T("2026-12-20T13:00:00Z"));
  assert.equal(cs.length, 20);
  assert.equal(cs.filter((c) => c.kind.includes("weekend")).length, 19);
  const labor = cs.find((c) => c.kind.includes("Labor Day"));
  assert.deepEqual([iso(labor.closesAt), iso(labor.reopensAt)], ["2026-09-05T00:00:00.000Z", "2026-09-08T00:00:00.000Z"]);
  const thanks = cs.filter((c) => c.lastDay >= "2026-11-25" && c.lastDay <= "2026-11-27");
  assert.deepEqual(
    thanks.map((c) => [c.kind, iso(c.closesAt), iso(c.reopensAt)]),
    [
      ["Thanksgiving", "2026-11-26T01:00:00.000Z", "2026-11-27T01:00:00.000Z"],
      ["early close + weekend", "2026-11-27T18:00:00.000Z", "2026-11-30T01:00:00.000Z"],
    ],
  );
  // The weekend the clocks went back reopens at 20:00 EST.
  const dst = cs.find((c) => c.lastDay === "2026-10-30");
  assert.deepEqual([iso(dst.closesAt), iso(dst.reopensAt)], ["2026-10-31T00:00:00.000Z", "2026-11-02T01:00:00.000Z"]);
  // The weekend in progress on 20 Dec (reopening 21 Dec 01:00 UTC) is not complete.
  assert.equal(cs.at(-1).lastDay, "2026-12-11");
  // Christmas 2026: early close Thursday 24 Dec at 13:00, closed until Sunday 27 Dec 20:00.
  const xmas = closures(T("2026-12-21T00:00:00Z"), T("2026-12-31T00:00:00Z"));
  assert.deepEqual(xmas.map((c) => [c.kind, iso(c.closesAt), iso(c.reopensAt)]), [["early close + weekend + Christmas", "2026-12-24T18:00:00.000Z", "2026-12-28T01:00:00.000Z"]]);
});

test("a reopen gap is the last round at or before the close against the first at or after the reopening", () => {
  const series = {
    A: [{ updatedAt: 90, answer: "100" }, { updatedAt: 100, answer: "200" }, { updatedAt: 300, answer: "220" }, { updatedAt: 400, answer: "1" }],
    B: [{ updatedAt: 50, answer: "100" }, { updatedAt: 350, answer: "90" }],
  };
  const g = reopenGap(series, 200, 300);
  assert.ok(Math.abs(g.stocks.A - 0.1) < 1e-12);
  assert.ok(Math.abs(g.stocks.B + 0.1) < 1e-12);
  assert.ok(Math.abs(g.index) < 1e-12);
  assert.equal(g.after.B.updatedAt, 350);
  assert.equal(reopenGap({ ...series, C: [{ updatedAt: 250, answer: "1" }] }, 200, 300), null);
});

/** A 1m kline opening at unix second `t`. */
const k = (t, close, quote = 100, trades = 1) => [t * 1000, "0", "0", "0", String(close), "1", t * 1000 + 59_999, String(quote), trades];

test("the 24/7 path carries each stock's last traded close forward and measures it against the pre-closure NAV", () => {
  const close = 6000, reopen = 6300; // a five-minute closure
  const klines = {
    A: [k(5880, 101, 999), k(6000, 99), k(6060, 97), k(6120, 0, 0, 0), k(6180, 103), k(6240, 102)],
    B: [k(5940, 100), k(6120, 98)],
  };
  const p = binancePath(klines, { A: 100, B: 100 }, close, reopen);
  // At the close: A 101, B 100 -> +0.5% against the NAV (the basis).
  assert.ok(Math.abs(p.atClose - 0.005) < 1e-12);
  // Lowest at 6180 (A 97, B 98), the minute without trades keeps A at 97.
  assert.ok(Math.abs(p.low.index + 0.025) < 1e-12);
  assert.equal(p.low.at, 6180);
  assert.ok(Math.abs(p.high.index - 0.005) < 1e-12);
  // Last minute before the reopening: A 102, B 98.
  assert.ok(Math.abs(p.last.index) < 1e-12);
  assert.ok(Math.abs(p.ownMove - (0.5 * (102 / 101 - 1) + 0.5 * (98 / 100 - 1))) < 1e-12);
  // Volume counts candles that open inside the closure only.
  assert.equal(p.volumeUsd.A, 400);
  assert.equal(p.volumeUsd.B, 100);
  const d = compare(0.01, p);
  assert.ok(Math.abs(d.underMark - 0.035) < 1e-12);
  assert.ok(Math.abs(d.overMark + 0.005) < 1e-12);
  assert.ok(Math.abs(d.lastError + 0.01) < 1e-12);
});

test("the summary counts liquidations a 24/7 price would make that the reopening does not confirm", () => {
  const row = (closesAt, gap, low, high, last) => ({
    closesAt,
    gap: { index: gap, stocks: { A: gap } },
    binance: { atClose: 0, low: { index: low, at: 0 }, high: { index: high, at: 0 }, last: { index: last }, ownMove: last, volumeUsd: { AAPL: 1, MSFT: 2, NVDA: 3, AMZN: 4, META: 5, TSLA: 6, GOOGL: 7 } },
    diff: compare(gap, { low: { index: low }, high: { index: high }, last: { index: last } }),
  });
  const s = summarize([row("a", 0.01, -0.015, 0.02, 0.012), row("b", -0.03, -0.035, 0, -0.02), row("c", 0.002, -0.001, 0.004, -0.001)]);
  assert.equal(s.closures, 3);
  assert.equal(s.reopenGap.worstNegative, -0.03);
  assert.equal(s.reopenGap.maxAbsAt, "b");
  assert.ok(Math.abs(s.reopenGap.shareOfCushion - 0.03 / 0.525) < 1e-12);
  assert.equal(s.binance.underMarkOver2pct, 1); // a: 2.5 points below the reopening
  assert.deepEqual(s.binance.liquidations["1%"], { unconfirmed: 1, confirmedEarlier: 1, reopenOnly: 0 });
  assert.deepEqual(s.binance.liquidations["5%"], { unconfirmed: 0, confirmedEarlier: 0, reopenOnly: 0 });
  assert.equal(s.binance.direction.binanceOwnMoveHits, 2);
  assert.equal(s.binance.volumeUsd.indexMedian, 28);
});

test("the daily proxy takes every gap of two or more calendar days, close to next open, on dates all stocks share", () => {
  const bars = {
    A: [
      { date: "2026-01-08", open: 10, close: 10 },
      { date: "2026-01-09", open: 10, close: 100 }, // Friday
      { date: "2026-01-12", open: 90, close: 95 }, // Monday
      { date: "2026-01-13", open: 95, close: 95 },
      { date: "2026-01-15", open: 99.75, close: 1 }, // after a closed Wednesday
    ],
    B: [
      { date: "2026-01-09", open: 1, close: 50 },
      { date: "2026-01-12", open: 50, close: 1 },
      { date: "2026-01-13", open: 1, close: 20 },
      { date: "2026-01-15", open: 22, close: 1 },
    ],
  };
  const rows = proxyClosures(bars);
  assert.deepEqual(rows.map((r) => [r.lastClose, r.nextOpen, r.days]), [["2026-01-09", "2026-01-12", 3], ["2026-01-13", "2026-01-15", 2]]);
  assert.ok(Math.abs(rows[0].index + 0.05) < 1e-12);
  assert.ok(Math.abs(rows[1].index - 0.075) < 1e-12);
  const s = proxySummary(rows);
  assert.equal(s.closures, 2);
  assert.equal(s.worst5[0].lastClose, "2026-01-09");
  assert.equal(s.beyondMinus5pct, 0);
  assert.equal(s.worstStock.symbol, "A");
});

test("median and quantile", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(quantile([0, 10], 0.99), 9.9);
});

test("the committed closure history agrees with its own rows", () => {
  const h = JSON.parse(readFileSync(new URL("./data/closure-history.json", import.meta.url), "utf8"));
  assert.equal(h.summary.closures, h.closures.length);
  assert.ok(h.closures.length >= 20);
  for (const c of h.closures) assert.ok(Date.parse(c.reopensAt) > Date.parse(c.closesAt));
  const worst = Math.min(...h.closures.map((c) => c.gap.index));
  assert.ok(Math.abs(worst - h.summary.reopenGap.worstNegative) < 1e-6);
});

test("a stock's worst night is its largest fall from one close to the next open", () => {
  const day = (date, open, close) => ({ date, open, close });
  const bars = {
    A: [day("2026-01-05", 100, 100), day("2026-01-06", 95, 110), day("2026-01-07", 88, 90), day("2026-01-08", 89, 80)],
    B: [day("2026-01-05", 10, 10), day("2026-01-06", null, null), day("2026-01-07", 7, 7)],
  };
  assert.deepEqual(worstNights(bars).map((n) => [n.symbol, Math.round(n.gap * 100), n.lastClose, n.nextOpen]), [
    ["B", -30, "2026-01-05", "2026-01-07"],
    ["A", -20, "2026-01-06", "2026-01-07"],
  ]);
});
