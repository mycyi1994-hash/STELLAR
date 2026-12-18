// What the vault's rules are worth in basis points, measured on recorded prices. Reproducible: it
// reads Binance bStocks one-minute candles for the window of data/feed-history.json (every Chainlink
// round of the Coinbase NAV feeds on Base, the prices the vault fills at) and compares the two at
// the level the vault trades: the equal-weight index, not single stocks.
//
// It answers four questions a liquidity provider should ask:
//   1. How far can the fill price be from a second market, and how often is that more than the fee?
//   2. What could an LP take from the others by stepping out and back in around those gaps, with
//      and without the fee on LP moves?
//   3. What is the free look of a cancellable order worth?
//   4. What did carrying the index cost over the window?
//
//   node economics.mjs    writes data/economics.json
import { readFileSync, writeFileSync } from "node:fs";
import { lastAt } from "./chainlink.mjs";
import { BINANCE_API, pair } from "./binance.mjs";

const hist = JSON.parse(readFileSync("data/feed-history.json", "utf8"));
const FROM = Date.parse(hist.summary.window.from) / 1000;
const TO = Date.parse(hist.summary.window.to) / 1000;
const SYMS = Object.keys(hist.series);
const FEE = 30; // fee_bps
const CAP = 0.8; // cap_bps: holders' claims over LP equity, at most
const BACKUP_MAX_AGE = 3600;
const FILL_DELAY = 20;

// Same session arithmetic as backup-history.mjs: an EST window with no NYSE holiday.
const ny = (t) => {
  const d = new Date((t - 5 * 3600) * 1000);
  return [d.getUTCDay(), d.getUTCHours() * 60 + d.getUTCMinutes()];
};
const feedOpen = (t) => {
  const [wd, m] = ny(t);
  return m >= 1200 ? wd <= 4 : wd >= 1 && wd <= 5;
};
const regular = (t) => {
  const [wd, m] = ny(t);
  return wd >= 1 && wd <= 5 && m >= 570 && m < 960;
};

const backup = {};
for (const s of SYMS) {
  backup[s] = [];
  for (let t = FROM - 6 * 3600; t < TO; t += 60_000) {
    const r = await fetch(`${BINANCE_API}/api/v3/klines?symbol=${pair(s)}&interval=1m&startTime=${t * 1000}&limit=1000`);
    if (!r.ok) throw new Error(`binance ${pair(s)} HTTP ${r.status}`);
    for (const k of await r.json()) {
      if (Number(k[8]) > 0) backup[s].push({ updatedAt: Math.floor(Number(k[6]) / 1000), answer: Math.round(Number(k[4]) * 1e8) });
    }
  }
  console.log(s, pair(s), backup[s].length, "traded minutes");
}

const pctile = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const r1 = (x) => Math.round(x * 10) / 10;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const stats = (xs) => ({ mean: r1(mean(xs)), p50: r1(pctile(xs, 50)), p90: r1(pctile(xs, 90)), p99: r1(pctile(xs, 99)), max: r1(Math.max(...xs)) });
const pct = (n, d) => `${((100 * n) / d).toFixed(2)}%`;

// One row per minute the feeds are live and Binance may vote: both index values with the same
// units (equal weight at the first minute), and the gap in basis points, Binance over Coinbase.
let units = null;
const rows = [];
const age = Object.fromEntries(SYMS.map((s) => [s, []]));
for (let t = FROM; t < TO; t += 60) {
  if (!feedOpen(t)) continue;
  const p = {};
  const b = {};
  let oldest = 0;
  let ok = true;
  for (const s of SYMS) {
    const x = lastAt(hist.series[s], t);
    const y = lastAt(backup[s], t);
    if (!x || !y) {
      ok = false;
      break;
    }
    p[s] = Number(x.answer);
    b[s] = Number(y.answer);
    oldest = Math.max(oldest, t - y.updatedAt);
    age[s].push((t - x.updatedAt) / 60);
  }
  if (!ok || oldest > BACKUP_MAX_AGE) continue;
  units ??= Object.fromEntries(SYMS.map((s) => [s, 1 / (SYMS.length * p[s])]));
  let navP = 0;
  let navB = 0;
  for (const s of SYMS) {
    navP += units[s] * p[s];
    navB += units[s] * b[s];
  }
  rows.push({ t, regular: regular(t), navP, navB, gap: (navB / navP - 1) * 1e4 });
}

// 1. The fill price against a second market.
const gapStats = (rs) => {
  const g = rs.map((r) => Math.abs(r.gap));
  const over = g.filter((x) => x > FEE);
  return {
    minutes: rs.length,
    absGapBps: stats(g),
    overOneFee: pct(over.length, g.length),
    overRoundTripFees: pct(g.filter((x) => x > 2 * FEE).length, g.length),
    // What a trader who only trades when the gap beats the fee keeps, per dollar traded.
    edgeOverFeeBpsWhenOver: over.length ? r1(mean(over.map((x) => x - FEE))) : 0,
  };
};

// 2. An LP stepping out and back in. With holders' claims at `CAP` of LP equity, a gap of g bps in
// the index misstates an LP share by CAP * g bps, if the Binance index is where the Coinbase NAV
// goes next. The LP leaves when the gap is at least `T` bps one way and returns when it is as
// much the other way; each cycle takes CAP * (gap out - gap in) bps of its stake from the LPs who
// stayed. The vault charges `fee` bps on the exposure moved, each way: CAP * fee bps of the stake.
function lpTiming(T, feeBps) {
  let inPool = true;
  let outAt = 0;
  let cycles = 0;
  let total = 0;
  for (const r of rows) {
    if (inPool && r.gap >= T) {
      inPool = false;
      outAt = r.gap;
    } else if (!inPool && r.gap <= -T) {
      inPool = true;
      const gain = CAP * (outAt - r.gap - 2 * feeBps);
      cycles++;
      total += gain;
    }
  }
  return { cycles, totalBps: r1(total) };
}
const best = (feeBps) => {
  let top = { thresholdBps: 0, cycles: 0, totalBps: 0 };
  for (let T = 1; T <= 60; T++) {
    const x = lpTiming(T, feeBps);
    if (x.totalBps > top.totalBps) top = { thresholdBps: T, ...x };
  }
  return top;
};

// 3. The free look of a cancellable order: until its price arrives the owner may cancel, so it
// holds an option on the index over that wait. Its value is about 0.4 * sigma * sqrt(wait) for an
// at-the-money option, with sigma from one-minute moves of the Binance index in regular hours.
const moves = [];
for (let i = 1; i < rows.length; i++) {
  const [a, c] = [rows[i - 1], rows[i]];
  if (a.regular && c.regular && c.t - a.t === 60) moves.push(Math.log(c.navB / a.navB) * 1e4);
}
const sd1m = Math.sqrt(mean(moves.map((x) => x * x)));
const look = (secs) => r1(0.4 * sd1m * Math.sqrt(secs / 60));

// 4. Carrying the index: LPs owe holders the index, so a rise is their loss on the claims.
const first = rows[0];
const last = rows[rows.length - 1];
const move = (last.navP / first.navP - 1) * 100;

const summary = {
  window: hist.summary.window,
  note:
    "index = equal weight at the first minute; gap = Binance bStocks index over Coinbase NAV index, per minute of feed hours with Binance traded in the last hour; fee 30 bps each way; cap 80%",
  fillPriceVsSecondMarket: {
    regularHours: gapStats(rows.filter((r) => r.regular)),
    outsideRegularHours: gapStats(rows.filter((r) => !r.regular)),
    all: gapStats(rows),
    coinbaseRoundAgeMinutesP50: Object.fromEntries(SYMS.map((s) => [s, Math.round(pctile(age[s], 50))])),
  },
  lpSteppingOutAndIn: {
    assumption:
      "holders' claims at 80% of LP equity; the Coinbase NAV moves to the Binance index; the best threshold in hindsight; totalBps is of the LP's stake over the window",
    withoutFee: best(0),
    withFeeOnExposureMoved: best(FEE),
  },
  cancelOption: {
    oneMinuteMoveBpsRegularHours: r1(sd1m),
    valueBps: { [`${FILL_DELAY}s`]: look(FILL_DELAY), "50s": look(50), "1h": look(3600) },
    feeBps: FEE,
  },
  carryingTheIndex: {
    indexMovePercent: Math.round(move * 100) / 100,
    lpGainOrLossPercentOfEquityAtCap: Math.round(-CAP * move * 100) / 100,
    feesToMatchPercentOfClaims: Math.round(Math.abs(move) * 100) / 100,
    roundTripsOfClaimsToMatch: r1(Math.abs(move) / ((2 * FEE) / 100)),
  },
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync("data/economics.json", JSON.stringify({ summary }, null, 1) + "\n");
