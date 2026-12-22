// Binance bStocks: the tokenized US stocks Binance lists as spot pairs (<SYM>BUSDT), trading around
// the clock. The guard's witness: nobody signs these prices, so the guard never uses one as the
// price. It only confirms a signed one, at hours when no second signed feed moves.
//
// A post is the median close of the last five closed one-minute candles that had trades, within the
// three hours before the newest of them: price = that close (8 decimals; with fewer than five traded
// minutes, the lower middle one), source_time = the newest traded candle's close time, round = its
// open time in ms. A minute without trades is skipped, so source_time is when the market last traded,
// and the guard's witness_max_age bounds how long ago that may be. One trade, however far off, moves
// one candle and not the median: it takes trades in three separate minutes to move the price. The
// quote is in USDT, not dollars (the guard's gap limit absorbs USDT's normal drift).
//
// The median never crosses a market closure. Binance trades through weekends and holidays, so after
// a reopening (Sunday 20:00 New York) three hours of candles reach back into the closure, and a
// price of the new session would be mostly closed-market trades. Once the newest candle is in a 24/5
// session, only candles opened since that session began count: the first post after a reopening is
// one traded minute, the lower of two, and so on up to five. Everywhere else, 09:30 and 16:00
// included, the market runs on and five traded minutes are the same market, so the rule is what it
// was. The start of the session comes from the calendar (session.mjs), so anyone can recompute it.
//
// A market nobody trades has no opinion. Each post carries the dollars traded in the stock in the
// hour before it: the quote volume of the sixty one-minute candles up to `until`, a whole minute a
// little behind the clock. The witness contract was deployed with a floor (FLOOR_USD), and a post
// under it changes no price there, so the guard stops counting that stock's witness until it trades
// again. The floor keeps out a dead book, not a determined liar: one's own trades count as dollars
// too. What it costs is in data/limits.json (limits.mjs, `witness_floor_usd`): replayed since 10 Aug
// 2026, a stock has a price in 99.7% of the minutes outside regular hours with it and 99.9% without,
// and all seven at once in 98.3% against 99.6%. At $1,000 that would be 84.7%.
//
// Public market data, no key: https://data-api.binance.vision (api.binance.com is geo-blocked for
// some hosts; the data mirror serves the same klines). Anyone can check a post with
//   GET /api/v3/klines?symbol=<SYM>BUSDT&interval=1m&endTime=<round>&limit=180
import { stretchOpen } from "./session.mjs";

export const BINANCE_API = process.env.BINANCE_API_URL || "https://data-api.binance.vision";
/** What the witness contract's source() says. */
export const BINANCE_NAME = "Binance bStocks spot (<SYM>BUSDT), median close of the last 5 traded 1m candles; no vote under $250 traded in the hour";
export const MEDIAN_OF = 5;
const WINDOW_MIN = 180;
/** Dollars a stock must have traded in an hour for the witness to count its price. */
export const FLOOR_USD = 250;
/** Seconds the hour's end stays behind the clock, so that the ledger's time has passed it. */
const BEHIND = 15;

/** The whole minute (unix seconds) the hour of a post made at `nowMs` ends at. */
export const hourEnd = (nowMs) => Math.floor((nowMs - BEHIND * 1000) / 60_000) * 60;

/** Dollars (8 decimals) traded in the hour up to `until`: the quote volume of the sixty one-minute
 *  candles that opened in it. Pure, like postFrom. */
export function tradedIn(klines, until) {
  const end = until * 1000;
  return klines.filter((k) => Number(k[0]) >= end - 3_600_000 && Number(k[0]) < end).reduce((sum, k) => sum + toUnits(k[7]), 0n);
}

export const pair = (symbol) => `${symbol}BUSDT`;

/** "338.48000000" -> 33848000000n (8 decimals, truncated). */
export function toUnits(s) {
  const [i, f = ""] = String(s).split(".");
  return BigInt(i + (f + "00000000").slice(0, 8));
}

async function get(path) {
  const r = await fetch(`${BINANCE_API}${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`binance ${path.split("?")[0]} HTTP ${r.status}`);
  return r.json();
}

/** The last closed traded candle of a kline list at `nowMs`, or null. */
export function lastTraded(klines, nowMs) {
  for (let i = klines.length - 1; i >= 0; i--) {
    const k = klines[i];
    if (Number(k[6]) < nowMs && Number(k[8]) > 0) return k;
  }
  return null;
}

/** The post for one stock from a kline list at `nowMs`, or null when nothing traded:
 *  { price, sourceTime, round, minutes } where `minutes` is how many traded closes the price is the
 *  median of. Pure: relay.mjs posts it and verify.mjs recomputes it from the same candles. */
export function postFrom(klines, nowMs) {
  const last = lastTraded(klines, nowMs);
  if (!last) return null;
  const at = Number(last[0]);
  const opened = stretchOpen(Math.floor(at / 1000));
  const from = Math.max(at - (WINDOW_MIN - 1) * 60_000, (opened ?? 0) * 1000);
  const closes = klines
    .filter((k) => Number(k[0]) >= from && Number(k[0]) <= at && Number(k[8]) > 0)
    .slice(-MEDIAN_OF)
    .map((k) => toUnits(k[4]))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const price = closes[Math.floor((closes.length - 1) / 2)];
  return { price, sourceTime: BigInt(Math.floor(Number(last[6]) / 1000)), round: BigInt(at), minutes: closes.length };
}

/** One read per symbol: { until, quotes: [{ symbol, price, sourceTime, round, minutes, volume }] },
 *  `volume` being the dollars (8 decimals) traded in the hour up to `until`. A stock without a trade
 *  in the last three hours is left out (the contract keeps its previous quote, which ages out). */
export async function readBinance(symbols, { nowMs = Date.now() } = {}) {
  const until = hourEnd(nowMs);
  // Twice the window: the median looks back three hours from the newest trade, which may itself
  // be up to three hours old.
  const quotes = await Promise.all(
    symbols.map(async (symbol) => {
      const klines = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&limit=${2 * WINDOW_MIN}`);
      const p = postFrom(klines, nowMs);
      if (!p || nowMs - Number(p.round) > WINDOW_MIN * 60_000) return null;
      return { symbol, ...p, volume: tradedIn(klines, until) };
    }),
  );
  return { until, quotes: quotes.filter(Boolean) };
}

/** What a post with this round should hold, recomputed from Binance, or null if the
 *  round is not a traded candle. For verification. */
export async function expectedAt(symbol, round) {
  const klines = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&endTime=${round}&limit=${WINDOW_MIN}`);
  const p = postFrom(klines, Number(round) + 60_000);
  return p && p.round === BigInt(round) ? p : null;
}

/** The dollars (8 decimals) traded in a stock in the hour up to `until`, recomputed from Binance.
 *  For verification. */
export async function tradedAt(symbol, until) {
  const end = Number(until) * 1000;
  return tradedIn(await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&startTime=${end - 3_600_000}&endTime=${end - 1}&limit=60`), Number(until));
}
