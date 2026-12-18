import { test } from "node:test";
import assert from "node:assert/strict";
import { exitLimit, lpFee } from "../src/poolLimits.ts";
import { marketNotice } from "../src/marketStatus.ts";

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
  assert.match(marketNotice(snapshot({ blocked_by: 5 }), 300).detail, /fresh/);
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
    assert.match(n.detail, /Opens Sun 20:00 New York \(in 34h\)\. .*Practice any hour/);
    assert.equal(marketNotice(snapshot({ state: 2, blocked_by: 4, next_open: BigInt(sunday) }), 300).title, "US market holiday");
    assert.equal(marketNotice(snapshot({ state: 3, blocked_by: 4 }), 300).title, "US market closed early");
    assert.doesNotMatch(marketNotice(snapshot({ state: 1, next_open: 0n }), 300).detail, /Opens/);
  } finally {
    Date.now = t;
  }
});

test("a rotated relay and an off-peg dollar each explain the hold", () => {
  assert.equal(marketNotice(snapshot({ blocked_by: 20 }), 300).title, "Prices stopped");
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
