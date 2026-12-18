// Binance bStocks: the tokenized US stocks Binance lists as spot pairs (<SYM>BUSDT), trading around
// the clock. The guard's backup source: it confirms the Coinbase price at any hour and prices a
// stock when Coinbase cannot.
//
// A post is the last closed one-minute candle that had trades: price = its close (8 decimals),
// source_time = its close time, round = its open time in ms. A minute without trades is skipped, so
// source_time is when the market last traded, and the guard's backup_max_age bounds how long ago that
// may be. The quote is in USDT, not dollars (the guard's 3% band absorbs USDT's normal drift).
//
// Public market data, no key: https://data-api.binance.vision (api.binance.com is geo-blocked for
// some hosts; the data mirror serves the same klines). Anyone can check a post with
//   GET /api/v3/klines?symbol=<SYM>BUSDT&interval=1m&startTime=<round>&limit=1
export const BINANCE_API = process.env.BINANCE_API_URL || "https://data-api.binance.vision";
export const BINANCE_NAME = "Binance bStocks spot (<SYM>BUSDT), last traded 1m close";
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

/** One read per symbol: { symbol, price, sourceTime, round }. Throws if a stock has no trade in
 *  the last `minutes` minutes (the relay keeps its previous quote, which then ages out). */
export async function readBinance(symbols, { minutes = 180, nowMs = Date.now() } = {}) {
  return Promise.all(
    symbols.map(async (symbol) => {
      const klines = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&limit=${minutes}`);
      const k = lastTraded(klines, nowMs);
      if (!k) throw new Error(`binance ${pair(symbol)}: no trade in ${minutes} min`);
      return {
        symbol,
        price: toUnits(k[4]),
        sourceTime: BigInt(Math.floor(Number(k[6]) / 1000)),
        round: BigInt(k[0]),
      };
    }),
  );
}

/** The candle a post claims to be, for verification. */
export async function candleAt(symbol, round) {
  const [k] = await get(`/api/v3/klines?symbol=${pair(symbol)}&interval=1m&startTime=${round}&limit=1`);
  return k && BigInt(k[0]) === BigInt(round) ? k : null;
}
