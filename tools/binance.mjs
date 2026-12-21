// Binance bStocks: the tokenized US stocks Binance lists as spot pairs (<SYM>BUSDT), trading around
// the clock. The guard's backup source: it confirms the Coinbase price at any hour and prices a
// stock when Coinbase cannot.
//
// A post is the median close of the last five closed one-minute candles that had trades, within the
// three hours before the newest of them: price = that close (8 decimals; with fewer than five traded
// minutes, the lower middle one), source_time = the newest traded candle's close time, round = its
// open time in ms. A minute without trades is skipped, so source_time is when the market last traded,
// and the guard's backup_max_age bounds how long ago that may be. One trade, however far off, moves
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
// Relays deployed before 20 Dec 2026 say "last traded 1m close" in source(): for them the post is
// the newest traded candle's close, as it was. relay.mjs and verify.mjs read source() and use the
// rule that relay states.
//
// Public market data, no key: https://data-api.binance.vision (api.binance.com is geo-blocked for
// some hosts; the data mirror serves the same klines). Anyone can check a post with
//   GET /api/v3/klines?symbol=<SYM>BUSDT&interval=1m&endTime=<round>&limit=180
import { stretchOpen } from "./session.mjs";

export const BINANCE_API = process.env.BINANCE_API_URL || "https://data-api.binance.vision";
export const BINANCE_NAME = "Binance bStocks spot (<SYM>BUSDT), median close of the last 5 traded 1m candles";
/** The label of relays deployed before the median rule: they post the newest traded close. */
export const BINANCE_LAST_NAME = "Binance bStocks spot (<SYM>BUSDT), last traded 1m close";
export const MEDIAN_OF = 5;
const WINDOW_MIN = 180;

/** The rule a Binance relay's on-chain source() states: "median" or "last". */
export function binanceMode(label) {
  if (label === BINANCE_NAME) return "median";
  if (label === BINANCE_LAST_NAME) return "last";
  throw new Error(`not a Binance relay label: "${label}"`);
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
export function postFrom(klines, nowMs, mode = "median") {
  const last = lastTraded(klines, nowMs);
  if (!last) return null;
  const at = Number(last[0]);
  let price = toUnits(last[4]);
  let minutes = 1;
  if (mode === "median") {
    const opened = stretchOpen(Math.floor(at / 1000));
    const from = Math.max(at - (WINDOW_MIN - 1) * 60_000, (opened ?? 0) * 1000);
    const closes = klines
      .filter((k) => Number(k[0]) >= from && Number(k[0]) <= at && Number(k[8]) > 0)
      .slice(-MEDIAN_OF)
      .map((k) => toUnits(k[4]))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    price = closes[Math.floor((closes.length - 1) / 2)];
    minutes = closes.length;
  } else if (mode !== "last") throw new Error(`unknown Binance mode ${mode}`);
  return { price, sourceTime: BigInt(Math.floor(Number(last[6]) / 1000)), round: BigInt(at), minutes };
}

/** One read per symbol: { symbol, price, sourceTime, round, minutes }. Throws if a stock has no
 *  trade in the last three hours (the relay keeps its previous quote, which then ages out). */
export async function readBinance(symbols, { mode = "median", nowMs = Date.now() } = {}) {
  // Twice the window: the median looks back three hours from the newest trade, which may itself
  // be up to three hours old.
  const limit = mode === "median" ? 2 * WINDOW_MIN : WINDOW_MIN;
  return Promise.all(
    symbols.map(async (symbol) => {
      const klines = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&limit=${limit}`);
      const p = postFrom(klines, nowMs, mode);
      if (!p || nowMs - Number(p.round) > WINDOW_MIN * 60_000) throw new Error(`binance ${pair(symbol)}: no trade in ${WINDOW_MIN} min`);
      return { symbol, ...p };
    }),
  );
}

/** What a post with this round should hold under `mode`, recomputed from Binance, or null if the
 *  round is not a traded candle. For verification. */
export async function expectedAt(symbol, round, mode = "median") {
  const klines = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&endTime=${round}&limit=${WINDOW_MIN}`);
  const p = postFrom(klines, Number(round) + 60_000, mode);
  return p && p.round === BigInt(round) ? p : null;
}

/** The candle a post claims to be, for verification. */
export async function candleAt(symbol, round) {
  const [k] = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&startTime=${round}&limit=1`);
  return k && BigInt(k[0]) === BigInt(round) ? k : null;
}
