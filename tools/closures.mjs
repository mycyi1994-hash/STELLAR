// Every market closure we can observe, measured two ways: what a lender that withholds the price
// takes at the reopening, and what a lender marking to a 24/7 price would have seen meanwhile.
//
// A. Exact, on the live sources (from the start of the current Chainlink phase, 5 Aug 2026):
//    - each closure of the 24/5 session, from the same NYSE rules as MarketClock (weekends Friday
//      20:00 to Sunday 20:00 New York, full-day holidays, early closes at 13:00), DST-aware;
//    - the reopen gap: the seven Coinbase NAV feeds on Base, last round at or before the close
//      against the first round at or after the reopening (every round read, no key);
//    - the 24/7 price: Binance bStocks 1-minute klines through the closure, as an equal-weight
//      index against the pre-closure Coinbase NAV: its low, its high and its last value before the
//      reopening, and the quote volume traded.
// B. A longer proxy: Yahoo Finance daily bars of the seven since 18 May 2012 (META's first day),
//    previous regular close to next regular open over every closure of two or more calendar days.
//    That window also holds the Friday after-hours and the Sunday-night and Monday pre-market hours,
//    which Orbit7's 24/5 feeds do price, so it overstates Orbit7's closure: an upper estimate.
//
// Writes data/closure-history.json (per-closure rows and the summary, no raw bars or rounds).
// Public endpoints, no key: BASE_RPC_URL (default https://mainnet.base.org), BINANCE_API_URL
// (default https://data-api.binance.vision), Yahoo's chart endpoint. If Yahoo refuses, part B is
// skipped and the JSON says so.
//
//   node tools/closures.mjs            (npm run closures)
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { BINANCE_API, pair } from "./binance.mjs";
import { FEEDS, SYMBOLS } from "./feeds.mjs";

const DAY = 86_400;
const HOUR = 3_600;

// ---- NYSE calendar: the rules of contracts/session/src/lib.rs, in JavaScript ---------------------

/** Days since 1970-01-01 of a calendar date. */
export const dateDay = (y, m, d) => Date.UTC(y, m - 1, d) / 1000 / DAY;
/** 0 = Sunday ... 6 = Saturday. */
export const weekday = (day) => (day + 4) % 7;
const ymd = (day) => {
  const d = new Date(day * DAY * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
};
const nthWeekday = (y, m, wd, n) => {
  const first = dateDay(y, m, 1);
  return first + ((wd + 7 - weekday(first)) % 7) + 7 * (n - 1);
};
const lastMondayOfMay = (y) => {
  const last = dateDay(y, 5, 31);
  return last - ((weekday(last) + 6) % 7);
};
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return dateDay(y, Math.floor(n / 31), (n % 31) + 1);
}
const observed = (day) => (weekday(day) === 6 ? day - 1 : weekday(day) === 0 ? day + 1 : day);
const thanksgiving = (y) => nthWeekday(y, 11, 4, 4);

/** The NYSE full-day holiday on a New York calendar day, by name, or null. */
export function holidayName(day) {
  const [y] = ymd(day);
  const newYear = dateDay(y, 1, 1);
  if (weekday(newYear) !== 6 && day === observed(newYear)) return "New Year's Day";
  if (day === nthWeekday(y, 1, 1, 3)) return "Martin Luther King Jr. Day";
  if (day === nthWeekday(y, 2, 1, 3)) return "Washington's Birthday";
  if (day === easter(y) - 2) return "Good Friday";
  if (day === lastMondayOfMay(y)) return "Memorial Day";
  if (day === observed(dateDay(y, 6, 19))) return "Juneteenth";
  if (day === observed(dateDay(y, 7, 4))) return "Independence Day";
  if (day === nthWeekday(y, 9, 1, 1)) return "Labor Day";
  if (day === thanksgiving(y)) return "Thanksgiving";
  if (day === observed(dateDay(y, 12, 25))) return "Christmas";
  return null;
}
export const isHoliday = (day) => holidayName(day) !== null;
export function isEarlyClose(day) {
  const [y] = ymd(day);
  const monToThu = weekday(day) >= 1 && weekday(day) <= 4;
  return day === thanksgiving(y) + 1 || (monToThu && (day === dateDay(y, 7, 3) || day === dateDay(y, 12, 24)));
}
export const isTradingDay = (day) => weekday(day) !== 0 && weekday(day) !== 6 && !isHoliday(day);

/** Unix time of a New York day and minute: UTC-4 from 02:00 local on the second Sunday of March
 *  to 02:00 local on the first Sunday of November, UTC-5 otherwise. */
export function instant(day, minute) {
  const [y] = ymd(day);
  const start = nthWeekday(y, 3, 0, 2), end = nthWeekday(y, 11, 0, 1);
  const local = day * 1440 + minute;
  const dst = local >= start * 1440 + 120 && local < end * 1440 + 120;
  return day * DAY + minute * 60 + (dst ? 4 : 5) * HOUR;
}

/** Every closure of the 24/5 session that starts and ends inside [from, to] (unix seconds):
 *  { closesAt, reopensAt, kind, days }. A trading day's session runs from 20:00 New York the
 *  evening before to 20:00 on the day (13:00 on an early close); a gap between sessions is a closure. */
export function closures(from, to) {
  // lastDay / nextDay: the trading days before and after the closure; days: the New York days in between.
  const sessions = [];
  for (let d = Math.floor(from / DAY) - 7; d <= Math.ceil(to / DAY) + 7; d++) {
    if (isTradingDay(d)) sessions.push({ day: d, start: instant(d - 1, 20 * 60), end: instant(d, isEarlyClose(d) ? 13 * 60 : 20 * 60) });
  }
  const out = [];
  for (let i = 1; i < sessions.length; i++) {
    const a = sessions[i - 1], b = sessions[i];
    if (b.start <= a.end) continue; // the sessions run into each other
    if (a.end < from || b.start > to) continue;
    const between = [];
    for (let d = a.day + 1; d < b.day; d++) between.push(d);
    const holidays = between.map(holidayName).filter(Boolean);
    const weekend = between.some((d) => weekday(d) === 0 || weekday(d) === 6);
    const parts = [];
    if (isEarlyClose(a.day)) parts.push("early close");
    if (weekend) parts.push("weekend");
    if (holidays.length) parts.push(holidays.join(", "));
    const name = (d) => ymd(d).map((x) => String(x).padStart(2, "0")).join("-");
    out.push({ closesAt: a.end, reopensAt: b.start, kind: parts.join(" + "), lastDay: name(a.day), nextDay: name(b.day), days: between.map(name) });
  }
  return out;
}

// ---- measurements (pure) ---------------------------------------------------------------------

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function quantile(xs, q) {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/** Last round at or before `t` and first round at or after `t2`, of rounds sorted by updatedAt. */
export function roundsAround(rounds, t, t2) {
  let before = null, after = null;
  for (const r of rounds) {
    if (r.updatedAt <= t) before = r;
    if (r.updatedAt >= t2) { after = r; break; }
  }
  return { before, after };
}

/** The reopen gap per stock and for the equal-weight index (null unless every stock has both rounds). */
export function reopenGap(series, closesAt, reopensAt) {
  const stocks = {}, before = {}, after = {};
  for (const [sym, rounds] of Object.entries(series)) {
    const r = roundsAround(rounds, closesAt, reopensAt);
    if (!r.before || !r.after) return null;
    before[sym] = r.before;
    after[sym] = r.after;
    stocks[sym] = Number(r.after.answer) / Number(r.before.answer) - 1;
  }
  return { index: mean(Object.values(stocks)), stocks, before, after };
}

/** The 24/7 price through a closure. `klines[sym]` are Binance 1m klines ([openMs, o, h, l, c, v,
 *  closeMs, quoteVolume, trades, ...]) from before `closesAt` to `reopensAt`; `nav[sym]` the
 *  pre-closure Coinbase price. Each stock's price at a minute is its last traded 1m close (as the
 *  relayer posts it), carried forward; the index is the average of price/nav - 1 over the seven.
 *  Returns the index at the close, its low and high inside the closure, its last value before the
 *  reopening, the move of Binance's own index over the closure, and quote volume per stock. */
export function binancePath(klines, nav, closesAt, reopensAt) {
  const syms = Object.keys(nav);
  const pos = Object.fromEntries(syms.map((s) => [s, 0]));
  const px = Object.fromEntries(syms.map((s) => [s, null]));
  const volumeUsd = Object.fromEntries(syms.map((s) => [s, 0]));
  const trades = Object.fromEntries(syms.map((s) => [s, 0]));
  for (const s of syms) {
    for (const k of klines[s] ?? []) {
      const open = Number(k[0]) / 1000;
      if (open >= closesAt && open < reopensAt) { volumeUsd[s] += Number(k[7]); trades[s] += Number(k[8]); }
    }
  }
  // Advance each stock's last traded close to candles that closed by `t`.
  const at = (t) => {
    for (const s of syms) {
      const ks = klines[s] ?? [];
      while (pos[s] < ks.length && (Number(ks[pos[s]][6]) + 1) / 1000 <= t) {
        if (Number(ks[pos[s]][8]) > 0) px[s] = Number(ks[pos[s]][4]);
        pos[s]++;
      }
    }
    if (syms.some((s) => px[s] === null)) return null;
    const stocks = Object.fromEntries(syms.map((s) => [s, px[s] / nav[s] - 1]));
    return { vsNav: mean(Object.values(stocks)), stocks, prices: { ...px } };
  };
  const start = at(closesAt);
  let low = null, high = null, last = null;
  for (let t = closesAt + 60; t <= reopensAt; t += 60) {
    const p = at(t);
    if (!p) continue;
    if (!low || p.vsNav < low.index) low = { index: p.vsNav, at: t, stocks: p.stocks };
    if (!high || p.vsNav > high.index) high = { index: p.vsNav, at: t, stocks: p.stocks };
    last = { index: p.vsNav, at: t, prices: p.prices };
  }
  if (start && low.index > start.vsNav) low = { index: start.vsNav, at: closesAt, stocks: start.stocks };
  if (start && high.index < start.vsNav) high = { index: start.vsNav, at: closesAt, stocks: start.stocks };
  const ownMove = start && last ? mean(syms.map((s) => last.prices[s] / start.prices[s])) - 1 : null;
  return {
    atClose: start ? start.vsNav : null,
    low,
    high,
    last: last && { index: last.index, at: last.at },
    ownMove,
    volumeUsd,
    trades,
  };
}

/** One closure's comparison: how far the 24/7 price strayed past where the reopening landed. */
export function compare(gap, path) {
  return {
    underMark: gap - path.low.index, // > 0: the 24/7 price went this far below the reopening level
    overMark: path.high.index - gap, // > 0: ... this far above it
    lastError: path.last.index - gap, // the 24/7 mark just before the reopening, against the reopening
  };
}

const isoOf = (t) => (typeof t === "number" ? new Date(t * 1000).toISOString() : t);

/** Summary across measured closures (rows from main()). */
export function summarize(rows, cushion = 0.525) {
  const gaps = rows.map((r) => r.gap.index);
  const worstNeg = rows.reduce((a, r) => (r.gap.index < a.gap.index ? r : a));
  const worstAbs = rows.reduce((a, r) => (Math.abs(r.gap.index) > Math.abs(a.gap.index) ? r : a));
  const stockGaps = rows.flatMap((r) => Object.entries(r.gap.stocks).map(([s, g]) => ({ s, g, closesAt: r.closesAt })));
  const worstStock = stockGaps.reduce((a, x) => (x.g < a.g ? x : a));
  const out = {
    closures: rows.length,
    reopenGap: {
      medianAbs: median(gaps.map(Math.abs)),
      maxAbs: Math.abs(worstAbs.gap.index),
      maxAbsAt: worstAbs.closesAt,
      worstNegative: worstNeg.gap.index,
      worstNegativeAt: worstNeg.closesAt,
      worstStock: { symbol: worstStock.s, gap: worstStock.g, closesAt: worstStock.closesAt },
      shareOfCushion: Math.abs(worstAbs.gap.index) / cushion,
    },
    cushion,
  };
  const b = rows.filter((r) => r.binance);
  if (b.length) {
    const worstLow = b.reduce((a, r) => (r.binance.low.index < a.binance.low.index ? r : a));
    const worstHigh = b.reduce((a, r) => (r.binance.high.index > a.binance.high.index ? r : a));
    const worstUnder = b.reduce((a, r) => (r.diff.underMark > a.diff.underMark ? r : a));
    const worstOver = b.reduce((a, r) => (r.diff.overMark > a.diff.overMark ? r : a));
    const signed = b.filter((r) => r.gap.index !== 0 && r.binance.ownMove !== 0);
    const hit = (f) => signed.filter((r) => Math.sign(f(r)) === Math.sign(r.gap.index)).length;
    const slope = (f) => b.reduce((a, r) => a + f(r) * r.gap.index, 0) / b.reduce((a, r) => a + r.gap.index ** 2, 0);
    // A loan that a fall of x liquidates: closures where the 24/7 low reached -x but the reopening
    // did not (liquidated on a price the reopening did not confirm), and where both did (the 24/7
    // price let the lender act before the reopening).
    const liq = Object.fromEntries([0.01, 0.02, 0.05, 0.1].map((x) => [
      `${x * 100}%`,
      {
        unconfirmed: b.filter((r) => r.binance.low.index <= -x && r.gap.index > -x).length,
        confirmedEarlier: b.filter((r) => r.binance.low.index <= -x && r.gap.index <= -x).length,
        reopenOnly: b.filter((r) => r.binance.low.index > -x && r.gap.index <= -x).length,
      },
    ]));
    const perStock = Object.fromEntries(SYMBOLS.map((s) => {
      const v = b.map((r) => r.binance.volumeUsd[s]);
      return [s, { median: median(v), min: Math.min(...v), max: Math.max(...v) }];
    }));
    const totals = b.map((r) => Object.values(r.binance.volumeUsd).reduce((x, y) => x + y, 0));
    out.binance = {
      closures: b.length,
      worstLow: { index: worstLow.binance.low.index, at: isoOf(worstLow.binance.low.at), closesAt: worstLow.closesAt, reopenGap: worstLow.gap.index },
      highestHigh: { index: worstHigh.binance.high.index, at: isoOf(worstHigh.binance.high.at), closesAt: worstHigh.closesAt, reopenGap: worstHigh.gap.index },
      worstUnderMark: { by: worstUnder.diff.underMark, closesAt: worstUnder.closesAt },
      worstOverMark: { by: worstOver.diff.overMark, closesAt: worstOver.closesAt },
      underMarkOver1pct: b.filter((r) => r.diff.underMark > 0.01).length,
      underMarkOver2pct: b.filter((r) => r.diff.underMark > 0.02).length,
      overMarkOver1pct: b.filter((r) => r.diff.overMark > 0.01).length,
      overMarkOver2pct: b.filter((r) => r.diff.overMark > 0.02).length,
      medianAbsBasisAtClose: median(b.map((r) => Math.abs(r.binance.atClose))),
      direction: {
        closures: signed.length,
        binanceOwnMoveHits: hit((r) => r.binance.ownMove),
        lastVsNavHits: hit((r) => r.binance.last.index),
        coverageOwnMove: slope((r) => r.binance.ownMove),
        coverageLastVsNav: slope((r) => r.binance.last.index),
        medianAbsErrorWithheld: median(b.map((r) => Math.abs(r.gap.index))),
        medianAbsErrorLast247: median(b.map((r) => Math.abs(r.diff.lastError))),
        closer247: b.filter((r) => Math.abs(r.diff.lastError) < Math.abs(r.gap.index)).length,
      },
      liquidations: liq,
      volumeUsd: { perStock, indexMedian: median(totals), indexMin: Math.min(...totals) },
    };
  }
  return out;
}

/** Part B: every closure of two or more calendar days in daily bars. `bars[sym]` = [{ date
 *  "YYYY-MM-DD", open, close }]; only dates every stock has are used. Returns rows of the
 *  equal-weight previous-close to next-open move. */
export function proxyClosures(bars) {
  const syms = Object.keys(bars);
  const maps = Object.fromEntries(syms.map((s) => [s, new Map(bars[s].filter((b) => b.open > 0 && b.close > 0).map((b) => [b.date, b]))]));
  const dates = [...maps[syms[0]].keys()].filter((d) => syms.every((s) => maps[s].has(d))).sort();
  const rows = [];
  for (let i = 1; i < dates.length; i++) {
    const days = (Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 86_400_000;
    if (days < 2) continue;
    const stocks = Object.fromEntries(syms.map((s) => [s, maps[s].get(dates[i]).open / maps[s].get(dates[i - 1]).close - 1]));
    rows.push({ lastClose: dates[i - 1], nextOpen: dates[i], days, index: mean(Object.values(stocks)), stocks });
  }
  return rows;
}

export function proxySummary(rows) {
  const abs = rows.map((r) => Math.abs(r.index));
  const worst = [...rows].sort((a, b) => a.index - b.index).slice(0, 5).map((r) => ({ lastClose: r.lastClose, nextOpen: r.nextOpen, index: r.index }));
  const best = [...rows].sort((a, b) => b.index - a.index).slice(0, 5).map((r) => ({ lastClose: r.lastClose, nextOpen: r.nextOpen, index: r.index }));
  const worstStock = rows.flatMap((r) => Object.entries(r.stocks).map(([s, g]) => ({ symbol: s, gap: g, lastClose: r.lastClose, nextOpen: r.nextOpen }))).reduce((a, x) => (x.gap < a.gap ? x : a));
  return {
    closures: rows.length,
    from: rows[0]?.lastClose,
    to: rows.at(-1)?.nextOpen,
    medianAbs: median(abs),
    p99Abs: quantile(abs, 0.99),
    maxAbs: Math.max(...abs),
    worst5: worst,
    best5: best,
    beyondMinus5pct: rows.filter((r) => r.index < -0.05).length,
    beyondMinus10pct: rows.filter((r) => r.index < -0.1).length,
    worstStock,
  };
}

// ---- network ----------------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

async function getJson(url, { headers = {}, tries = 6 } = {}) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      if (r.ok) return r.json();
      const err = new Error(`${new URL(url).host} HTTP ${r.status}`);
      err.status = r.status;
      if (![418, 429, 500, 502, 503, 504].includes(r.status)) throw err;
      if (i >= tries) throw err;
    } catch (e) {
      if (e.status && ![418, 429, 500, 502, 503, 504].includes(e.status)) throw e;
      if (i >= tries) throw e;
    }
    await sleep(1000 * 2 ** i);
  }
}

async function pool(items, n, f) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await f(items[i], i); }
  }));
  return out;
}

const ABI = [
  { name: "latestRoundData", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }] },
  { name: "getRoundData", type: "function", stateMutability: "view", inputs: [{ type: "uint80" }], outputs: [{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }] },
  { name: "description", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
];

/** Every round of a feed's current phase, oldest first (walks back from the latest, 100 per multicall). */
async function phaseRounds(client, feed) {
  const [latest] = await client.readContract({ address: feed, abi: ABI, functionName: "latestRoundData" });
  const phase = latest >> 64n;
  let agg = latest & ((1n << 64n) - 1n);
  const out = [];
  while (agg >= 1n) {
    const ids = [];
    for (let i = 0n; i < 100n && agg - i >= 1n; i++) ids.push((phase << 64n) | (agg - i));
    let res;
    for (let t = 0; ; t++) {
      try {
        res = await client.multicall({ contracts: ids.map((id) => ({ address: feed, abi: ABI, functionName: "getRoundData", args: [id] })) });
        break;
      } catch (e) {
        if (t >= 6) throw e;
        await sleep(1000 * 2 ** t);
      }
    }
    for (const r of res) {
      if (r.status !== "success") throw new Error(`${feed}: round read failed: ${r.error?.shortMessage ?? r.error}`);
      const [id, answer, , updatedAt] = r.result;
      if (updatedAt > 0n) out.push({ round: id.toString(), answer: answer.toString(), updatedAt: Number(updatedAt) });
    }
    agg -= BigInt(ids.length);
  }
  return { phase: phase.toString(), rounds: out.reverse() };
}

/** Binance 1m klines of one symbol over [fromS, toS). */
async function klines1m(symbol, fromS, toS) {
  const out = [];
  let start = fromS * 1000;
  while (start < toS * 1000) {
    const ks = await getJson(`${BINANCE_API}/api/v3/klines?symbol=${pair(symbol)}&interval=1m&startTime=${start}&endTime=${toS * 1000 - 1}&limit=1000`);
    if (!ks.length) break;
    out.push(...ks);
    start = Number(ks.at(-1)[0]) + 60_000;
    if (ks.length < 1000) break;
  }
  return out;
}

async function yahooDaily(symbol, fromS, toS) {
  const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?period1=${fromS}&period2=${toS}&interval=1d`, { headers: { "user-agent": UA } });
  const r = j.chart?.result?.[0];
  if (!r) throw new Error(`yahoo ${symbol}: ${JSON.stringify(j.chart?.error)}`);
  const q = r.indicators.quote[0];
  return r.timestamp.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), open: q.open[i], close: q.close[i] }));
}

// ---- main -------------------------------------------------------------------------------------

const round6 = (x) => (x === null || x === undefined ? x : Math.round(x * 1e6) / 1e6);
const r6 = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round6(v)]));
const iso = (t) => new Date(t * 1000).toISOString();

async function main() {
  const { createPublicClient, http } = await import("viem");
  const { base } = await import("viem/chains");
  const client = createPublicClient({ chain: base, transport: http(process.env.BASE_RPC_URL ?? "https://mainnet.base.org", { retryCount: 6, retryDelay: 1000 }) });
  const nowS = Math.floor(Date.now() / 1000);

  // A1. Every Coinbase NAV round of the current phase.
  const series = {}, phases = {};
  for (const f of FEEDS) {
    const desc = await client.readContract({ address: f.feed, abi: ABI, functionName: "description" });
    if (desc !== f.description) throw new Error(`${f.symbol}: description ${desc}`);
    const { phase, rounds } = await phaseRounds(client, f.feed);
    series[f.symbol] = rounds;
    phases[f.symbol] = { phase, rounds: rounds.length, first: iso(rounds[0].updatedAt), last: iso(rounds.at(-1).updatedAt) };
    console.error(`${f.symbol}: phase ${phase}, ${rounds.length} rounds from ${phases[f.symbol].first}`);
  }
  const from = Math.max(...Object.values(series).map((r) => r[0].updatedAt));
  const to = Math.min(...Object.values(series).map((r) => r.at(-1).updatedAt));

  // A2-4. Each closure between the first round every feed has and the last.
  const rows = [];
  for (const c of closures(from, to)) {
    const gap = reopenGap(series, c.closesAt, c.reopensAt);
    if (!gap) continue;
    const firstAfter = Math.max(...Object.values(gap.after).map((r) => r.updatedAt));
    const lastBefore = Math.min(...Object.values(gap.before).map((r) => r.updatedAt));
    const row = {
      closesAt: iso(c.closesAt),
      reopensAt: iso(c.reopensAt),
      hours: (c.reopensAt - c.closesAt) / HOUR,
      kind: c.kind,
      lastDay: c.lastDay,
      nextDay: c.nextDay,
      days: c.days,
      coinbase: {
        oldestPriceBeforeCloseAgeS: c.closesAt - lastBefore,
        allSevenRepricedAfterS: firstAfter - c.reopensAt,
        before: Object.fromEntries(Object.entries(gap.before).map(([s, r]) => [s, { round: r.round, answer: r.answer, updatedAt: r.updatedAt }])),
        after: Object.fromEntries(Object.entries(gap.after).map(([s, r]) => [s, { round: r.round, answer: r.answer, updatedAt: r.updatedAt }])),
      },
      gap: { index: gap.index, stocks: gap.stocks },
      binance: null,
      diff: null,
    };
    const nav = Object.fromEntries(Object.entries(gap.before).map(([s, r]) => [s, Number(r.answer) / 1e8]));
    const ks = Object.fromEntries(await pool(SYMBOLS, 7, async (s) => [s, await klines1m(s, c.closesAt - 12 * HOUR, c.reopensAt)]));
    const path = binancePath(ks, nav, c.closesAt, c.reopensAt);
    if (path.low && path.last && path.atClose !== null) {
      row.binance = path;
      row.diff = compare(gap.index, path);
    }
    rows.push(row);
    const pct = (x) => (x === null || x === undefined ? "  n/a " : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`);
    console.error(`${row.closesAt} ${c.kind.padEnd(32)} gap ${pct(gap.index)}  24/7 low ${pct(path.low?.index)} high ${pct(path.high?.index)} last ${pct(path.last?.index)}`);
  }
  const summary = summarize(rows);

  // B. Yahoo daily proxy.
  let proxy;
  try {
    const p1 = Date.UTC(2012, 4, 18) / 1000;
    const bars = Object.fromEntries(await pool(SYMBOLS, 2, async (s) => [s, await yahooDaily(s, p1, nowS)]));
    const prows = proxyClosures(bars);
    // The same closures measured both ways, where they overlap.
    const exact = new Map(rows.map((r) => [r.lastDay, r]));
    const overlap = prows
      .filter((p) => exact.has(p.lastClose))
      .map((p) => ({ lastClose: p.lastClose, daily: p.index, exact: exact.get(p.lastClose).gap.index }));
    proxy = {
      source: "Yahoo Finance chart API, daily bars (split-adjusted open and close; dividends not removed)",
      label: "Proxy, not Orbit7's closure: previous regular close to next regular open, which also holds the Friday 16:00-20:00 after-hours and the Sunday-night and Monday pre-market hours that Orbit7's 24/5 feeds price. An upper estimate of the gap Orbit7 withholds through, not a bound.",
      summary: proxySummary(prows),
      overlapWithExact: {
        closures: overlap.length,
        medianAbsDaily: overlap.length ? median(overlap.map((o) => Math.abs(o.daily))) : null,
        medianAbsExact: overlap.length ? median(overlap.map((o) => Math.abs(o.exact))) : null,
        rows: overlap.map((o) => ({ lastClose: o.lastClose, daily: round6(o.daily), exact: round6(o.exact) })),
      },
      rows: prows.map((r) => ({ ...r, index: round6(r.index), stocks: Object.fromEntries(Object.entries(r.stocks).map(([s, g]) => [s, round6(g)])) })),
    };
  } catch (e) {
    proxy = { skipped: `Yahoo refused: ${e.message}` };
    console.error(proxy.skipped);
  }

  const out = {
    generated: iso(nowS),
    command: "npm run closures",
    sources: {
      reopenGap: "Chainlink tokenized-stock NAV feeds (Coinbase) on Base mainnet, every round of the current phase",
      price247: `Binance bStocks spot (<SYM>BUSDT) 1-minute klines, ${BINANCE_API}; last traded close carried forward; USDT taken as USD`,
      calendar: "NYSE rules as in contracts/session (checked against exchange_calendars XNYS); 24/5 session from 20:00 New York the evening before to 20:00 (13:00 on an early close)",
    },
    method: {
      reopenGap: "equal-weight average of the seven per-stock moves, last round at or before the close to first round at or after the reopening",
      excursion: "Binance equal-weight index against the pre-closure Coinbase NAV, minute by minute inside the closure: its low and high (includes the Binance-Coinbase basis)",
      underMark: "reopen gap minus the 24/7 low: how far below the reopening level a lender marking to the 24/7 price would have marked the collateral, at worst",
      overMark: "24/7 high minus the reopen gap",
      ownMove: "Binance's own equal-weight move from the close to its last minute before the reopening (no basis)",
      cushion: "Blend counts sMAG7 at 50% and USDC debt at 1/0.95, so a loan at the limit is 47.5% of collateral and stays covered through a fall of 52.5%",
    },
    window: { from: iso(from), to: iso(to), phases },
    summary,
    closures: rows.map((r) => ({
      ...r,
      gap: { index: round6(r.gap.index), stocks: Object.fromEntries(Object.entries(r.gap.stocks).map(([s, g]) => [s, round6(g)])) },
      binance: r.binance && {
        atClose: round6(r.binance.atClose),
        low: { index: round6(r.binance.low.index), at: iso(r.binance.low.at), stocks: r6(r.binance.low.stocks) },
        high: { index: round6(r.binance.high.index), at: iso(r.binance.high.at), stocks: r6(r.binance.high.stocks) },
        last: { index: round6(r.binance.last.index), at: iso(r.binance.last.at) },
        ownMove: round6(r.binance.ownMove),
        volumeUsd: Object.fromEntries(Object.entries(r.binance.volumeUsd).map(([s, v]) => [s, Math.round(v)])),
        trades: r.binance.trades,
      },
      diff: r.diff && Object.fromEntries(Object.entries(r.diff).map(([k, v]) => [k, round6(v)])),
    })),
    proxy,
  };
  writeFileSync(new URL("./data/closure-history.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
  console.log(JSON.stringify({ summary, proxy: proxy.summary ?? proxy, overlap: proxy.overlapWithExact && { ...proxy.overlapWithExact, rows: undefined } }, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
