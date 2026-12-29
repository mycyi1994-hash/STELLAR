import { test } from "node:test";
import assert from "node:assert/strict";
import { exitLimit, lpFee } from "../src/poolLimits.ts";
import { cancelLocked, marketNotice, nyTime, reopening, shortReason, shortStocks, until } from "../src/marketStatus.ts";

const snapshot = (nav, paused = false) => ({
  nav: { state: 0, live: false, tradable: false, max_gap_bps: 518, blocked_by: 9, ...nav },
  pool: { paused },
  components: [{ symbol: "AAPL", gap_bps: 110 }, { symbol: "NVDA", gap_bps: 518 }],
});

test("the vault gap and configured limit determine the hold explanation", () => {
  const n = marketNotice(snapshot({}), 300);
  assert.equal(n.state, "held");
  assert.match(n.detail, /NVDA.*5.18%.*3%/);
  assert.match(marketNotice(snapshot({}), 250).detail, /2.5%/);
  const later = marketNotice(snapshot({ max_gap_bps: 451 }), 300);
  assert.doesNotMatch(later.detail, /NVDA/);
  assert.match(later.detail, /4.51%/);
});

test("an old gap cannot take precedence over closure, paused buys or stale quotes", () => {
  assert.equal(marketNotice(snapshot({ blocked_by: 4 }), 300).state, "closed");
  assert.equal(marketNotice(snapshot({ state: 1 }), 300).state, "closed");
  assert.equal(marketNotice(snapshot({}, true), 300).state, "paused");
  assert.match(marketNotice(snapshot({ blocked_by: 5 }), 300).detail, /Too few sources/);
});

test("a hold for want of a second source names the quiet stock, and only then blames Binance", () => {
  const src = (...fresh) => fresh.map((f, i) => ({ symbol: ["AAPL", "MSFT", "NVDA"][i], price: 0, check: 1, fresh: f }));
  assert.deepEqual(shortStocks(src(3, 1, 7)), ["MSFT"]);
  assert.equal(shortReason(src(3, 1, 7)), "MSFT trades too little on Binance right now to confirm its price.");
  assert.equal(shortReason(src(1, 1, 3)), "AAPL and MSFT trade too little on Binance right now to confirm their prices.");
  // Binance is there and Coinbase is not: the stock is not quiet.
  assert.equal(shortReason(src(3, 2, 3)), "Too few sources have a current price for MSFT.");
  // Nothing from Binance for any of them: the source stopped, not the trading.
  assert.equal(shortReason(src(1, 1, 1)), "Too few sources have a current price.");
  assert.equal(shortReason(undefined), "Too few sources have a current price.");
  assert.match(marketNotice({ ...snapshot({ blocked_by: 5 }), sources: src(3, 1, 7) }, 300).detail, /^MSFT/);
});

test("a live reading at the threshold can pass, unknown blockers never do", () => {
  const ok = { live: true, tradable: true, blocked_by: 0, max_gap_bps: 300 };
  assert.equal(marketNotice(snapshot(ok), 300).state, "open");
  assert.equal(marketNotice(snapshot({ ...ok, tradable: false }), 300).state, "paused");
  assert.equal(marketNotice(snapshot({ ...ok, blocked_by: 17 }), 300).state, "held");
});

test("a closed market names the reopening and points to practice; holidays and early closes say so", () => {
  const now = 1_797_692_400; // Saturday 19 Dec 2026 15:00 UTC
  const sunday = 1_797_814_800; // Sunday 20 Dec 2026 20:00 New York
  const t = Date.now;
  Date.now = () => now * 1000;
  try {
    const n = marketNotice(snapshot({ state: 1, blocked_by: 4, next_open: BigInt(sunday) }), 300);
    assert.equal(n.title, "US market closed");
    assert.equal(n.detail, "Opens Sun 20:00 New York (in 1d 10h).");
    assert.equal(marketNotice(snapshot({ state: 2, blocked_by: 4, next_open: BigInt(sunday) }), 300).title, "US market holiday");
    assert.equal(marketNotice(snapshot({ state: 3, blocked_by: 4 }), 300).title, "US market closed early");
    assert.doesNotMatch(marketNotice(snapshot({ state: 1, next_open: 0n }), 300).detail, /Opens/);
  } finally {
    Date.now = t;
  }
});

test("durations use one style: days and hours, then hours and minutes, then minutes", () => {
  assert.equal(until(36 * 3600, 0), "1d 12h");
  assert.equal(until(29 * 86400 + 6 * 3600, 0), "29d 6h");
  assert.equal(until(5 * 3600 + 20 * 60, 0), "5h 20m");
  assert.equal(until(45 * 60 - 10, 0), "45m");
  assert.equal(until(24 * 3600 - 20, 0), "1d 0h");
  assert.equal(until(10, 20), "0m");
  assert.equal(reopening(1_797_814_800, 1_797_814_800 - 30 * 60), "Sun 20:00 New York (in 30m)");
  assert.equal(reopening(1_797_814_800, 1_797_814_800 + 1), null);
});

test("a market that does not trade and an off-peg dollar each explain the hold", () => {
  assert.match(marketNotice(snapshot({ blocked_by: 24 }), 300).detail, /No price has moved/);
  assert.match(marketNotice(snapshot({ blocked_by: 19 }), 300).detail, /USDC.*Reflector/);
});

test("pool exit estimates round required equity up, respect the cap and never exceed the position", () => {
  const limit = (lp_equity, liability, lpValue = 100n) => exitLimit({ lp_equity, liability }, { lpValue }, 8000);
  assert.equal(limit(100n, 80n), 0n);
  assert.equal(limit(100n, 79n), 1n);
  assert.equal(limit(100n, 60n), 25n);
  assert.equal(limit(100n, 20n, 5n), 5n);
  assert.equal(limit(100n, 0n), 100n);
  assert.equal(limit(100n, 91n), 0n);
});

test("an LP move pays the trade fee on the claims it shifts, and nothing when holders are owed nothing", () => {
  const D = 10_000_000n;
  // The contract's own case: claims 498.5, a 1,000 deposit into 1,001.5 of equity takes over about 249.
  assert.equal(lpFee(4985n * D / 10n, 1000n * D, 20015n * D / 10n, 30), ((4985n * D / 10n) * (1000n * D)) / (20015n * D / 10n) * 30n / 10000n);
  // Half the LP shares hand back half the claims: 0.30% of 400.
  assert.equal(lpFee(800n * D, 1n, 2n, 30), 12n * D / 10n);
  assert.equal(lpFee(0n, 1n, 2n, 30), 0n);
  assert.equal(lpFee(800n * D, 0n, 2n, 30), 0n);
  assert.equal(lpFee(800n * D, 1n, 0n, 30), 0n);
});

test("one clock: New York time, 24 h, with or without the date", () => {
  assert.equal(nyTime(1_797_814_800), "Sun 20:00 New York");
  assert.equal(nyTime(1_797_814_800, { date: true }), "Dec 20, 20:00 New York");
  // midnight reads 00:00, never 24:00
  assert.match(nyTime(1_797_814_800 + 4 * 3600), / 00:00 New York$/);
});

test("an order cannot be cancelled while it is about to fill, and can whenever prices are held or the market is closed", () => {
  const live = { live: true, state: 0, blocked_by: 0 };
  const locked = (nav, now) => cancelLocked({ ...live, ...nav }, 1000, now, 20);
  assert.equal(locked({}, 1000), true);
  assert.equal(locked({}, 1919), true);
  assert.equal(locked({}, 1920), false); // 20 s + 15 min after it was placed
  assert.equal(locked({ live: false, blocked_by: 9 }, 1030), false);
  assert.equal(locked({ live: false, blocked_by: 5 }, 1030), false);
  assert.equal(locked({ live: false, state: 1, blocked_by: 4 }, 1030), false);
});
