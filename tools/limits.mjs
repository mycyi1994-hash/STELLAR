// The measurement behind PriceGuard's limits: replays its rule minute by minute over every open minute
// since 10 Aug 2026, for one stock at a time as a lender would ask, at the deployed limits and at others.
//
//   node limits.mjs [fromISO] [toISO]      writes data/limits.json
//
// Read from public endpoints, no key: every Chainlink round of the seven stocks on Base and Arbitrum,
// and Binance's five-minute candles (the witness posts from one-minute candles, so its price here can be
// a few minutes older). As in contracts/witness, a post changes and confirms a stock's price only while
// the stock traded the floor in the hour up to it, so a price lapses `max_age` after the last such hour.
// Not in the replay: outages of our posters, and the dollar check.
//
// The rule here is TypeScript (web/src/vote.ts and the lines below), not the contract. So the run at
// the deployed limits also keeps a sample of its moments, a few of every kind, in data/corpus.json:
// what each source held, the calendar, and the answer. `cargo test -p orbit7-guard` puts every one
// of them through the contract and fails on the first answer that differs.
import { writeFileSync } from "node:fs";
import { BINANCE_API, FLOOR_USD, pair } from "./binance.mjs";
import { clientFor, roundsSince } from "./chainlink.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { instant, isTradingDay, lastRegularOpen, newYork, regularOpen, stretchOpen } from "./session.mjs";
import { gapBps, vote } from "../web/src/vote.ts";
import { deployment } from "./stellar.mjs";

/** `SPLIT_BPS` and `RESTING_AGE` in contracts/guard: how far a signed price that does not vote may be
 *  from the one used, and for how long Arbitrum's counts. */
const SPLIT = 3_000;
const RESTING = 7 * 86_400;
/** Seconds in a Binance candle here. */
const STEP = 300;
const secs = (iso) => Math.floor(Date.parse(iso) / 60_000) * 60;
const FROM = secs(process.argv[2] ?? "2026-08-10T00:00:00Z");
const TO = secs(process.argv[3] ?? new Date().toISOString());
const { guard } = deployment();
const DEPLOYED = { gap: guard.max_gap_bps, spread: guard.max_spread_bps ?? 200, signed: guard.signed_max_age, witness: guard.witness_max_age, still: guard.max_still, floor: FLOOR_USD };

/** [time, price] of each round or trade, oldest first. */
async function chainlink(key) {
  const client = clientFor(SOURCES[key]);
  const out = {};
  for (const f of SOURCES[key].feeds) out[f.symbol] = (await roundsSince(client, f.feed, FROM - 7 * 86_400)).map((r) => [r.updatedAt, Number(r.answer) / 1e8]).filter(([t]) => t <= TO);
  return out;
}
/** Dollars traded in each five-minute candle outside regular hours, while the market is open. */
const quiet = {};
async function binance(symbol) {
  const rows = [];
  const all = [];
  const volumes = (quiet[symbol] = []);
  for (let ms = (FROM - 86_400) * 1000; ms < TO * 1000; ) {
    const r = await fetch(`${BINANCE_API}/api/v3/klines?symbol=${pair(symbol)}&interval=5m&startTime=${ms}&limit=1000`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Binance ${pair(symbol)}: HTTP ${r.status}`);
    const candles = await r.json();
    if (!candles.length) break;
    for (const k of candles) if (k[0] >= FROM * 1000 && stretchOpen(k[0] / 1000) !== null && regularOpen(k[0] / 1000) === null) volumes.push(Number(k[7]));
    all.push(...candles.filter((k) => Number(k[6]) < TO * 1000));
    ms = Number(candles.at(-1)[6]) + 1;
  }
  // [time, price] of every candle with a trade.
  for (const k of all) if (Number(k[8]) > 0) rows.push([Math.ceil(Number(k[6]) / 1000), Number(k[4])]);
  hours[symbol] = hourly(all);
  return rows;
}
/** The dollars traded in the hour up to each five-minute mark: [mark, dollars]. Every mark is there,
 *  with or without a trade, because the posters ask every minute. */
const hours = {};
function hourly(candles) {
  const out = [];
  if (!candles.length) return out;
  const traded = new Map(candles.map((k) => [Number(k[0]) / 1000, Number(k[7])]));
  let sum = 0;
  for (let t = Number(candles[0][0]) / 1000 + STEP; t <= TO; t += STEP) {
    sum += (traded.get(t - STEP) ?? 0) - (traded.get(t - STEP - 3600) ?? 0);
    out.push([t, sum]);
  }
  return out;
}
const [primary, check, ...traded] = await Promise.all([chainlink("index"), chainlink("check"), ...SYMBOLS.map(binance)]);
/** Every traded candle: what the stock did, whoever was listening. */
const market = Object.fromEntries(SYMBOLS.map((s, i) => [s, traded[i]]));

/** Times at which any stock of a source moved: the contract's `moved_at`. A signed price that changes 24
 *  hours after its last round is Chainlink's daily renewal (`RENEWAL` in contracts/signed). */
const moves = (feed, signed = true) =>
  Object.values(feed)
    .flatMap((rows) => rows.filter(([t, p], i) => i > 0 && p !== rows[i - 1][1] && !(signed && Math.abs(t - rows[i - 1][0] - 86_400) <= 1800)).map(([t]) => t))
    .sort((a, b) => a - b);
const movedOf = [moves(primary), null, moves(check)];
/** What the witness holds under a floor, by stock: at each five-minute mark whose hour traded the floor,
 *  [time of the last trade, its price, the mark], and when it moved. The posts of the five minutes after
 *  the mark say the same, the last of them `LAST_POST` seconds after it. */
const LAST_POST = STEP - 60;
const heard = {};
const witnessAt = (floor) => (heard[floor] ??= ((rows) => ({ rows, moved: moves(rows, false) }))(Object.fromEntries(SYMBOLS.map((s) => {
  const last = cursor(market[s].map(([t]) => t));
  return [s, hours[s].flatMap(([mark, usd]) => {
    const trade = market[s][last(mark)];
    return trade && usd >= floor ? [[...trade, mark]] : [];
  })];
}))));
/** A cursor over sorted rows: the index of the last one at or before `t`, for growing `t`. */
const cursor = (times) => {
  let i = -1;
  return (t) => {
    while (i + 1 < times.length && times[i + 1] <= t) i++;
    return i;
  };
};

/** A price as the contracts hold it: 8 decimals, a whole number. */
const units = (p) => Math.round(p * 1e8);
/** Which case of each kind to keep (a kind is a stock, an answer, the hours, who voted and how far
 *  apart): the 1st, 2nd, 3rd, 5th, 9th, 17th... so a kind that fills the whole window gives a dozen
 *  or so spread over it, and a rare one gives all it has. */
const kept = (n) => n <= 2 || Number.isInteger(Math.log2(n - 1));

/** Every minute's answer for each stock under limits `l`: minutes by reason, split by regular hours.
 *  With `corpus`, a sample of those minutes is added to it. */
function replay(l, corpus) {
  const seen = {};
  const witness = witnessAt(l.floor);
  const feeds = [primary, witness.rows, check];
  const at = feeds.map((f) => Object.fromEntries(SYMBOLS.map((s) => [s, cursor(f[s].map(([t, , mark]) => mark ?? t))])));
  const moved = [movedOf[0], witness.moved, movedOf[2]];
  const movedAt = moved.map(cursor);
  const [latest, before] = [0, 0].map(() => Object.fromEntries(SYMBOLS.map((s) => [s, cursor(market[s].map(([t]) => t))])));
  const count = { regular: {}, extended: {}, falling: {}, rising: {} };
  // Minutes in which all seven had a price at once: what a basket of them needs.
  const together = { regular: [0, 0], extended: [0, 0] };
  const held = Object.fromEntries(SYMBOLS.map((s) => [s, 0]));
  // The longest a stock had no price while the market was open, over the whole window.
  const gone = Object.fromEntries(SYMBOLS.map((s) => [s, 0]));
  const outage = Object.fromEntries(SYMBOLS.map((s) => [s, { minutes: 0 }]));
  let splits = 0;
  let longest = { minutes: 0 };
  let stops = 0;
  const stopped = {};
  for (let t = FROM; t < TO; t += 60) {
    const opened = stretchOpen(t);
    if (opened === null) {
      for (const s of SYMBOLS) gone[s] = 0;
      continue;
    }
    const regular = regularOpen(t);
    const since = [Math.max(opened, lastRegularOpen(t) ?? 0), opened, regular ?? Infinity];
    const trades = moved.map((m, s) => {
      const last = m[movedAt[s](t)] ?? 0;
      return last >= since[s] && t <= last + l.still;
    });
    const sum = count[regular === null ? "extended" : "regular"];
    const all = together[regular === null ? "extended" : "regular"];
    let priced = 0;
    for (const symbol of SYMBOLS) {
      const quote = feeds.map((f, s) => f[symbol][at[s][symbol](t)]);
      // When each was last confirmed: the signed ones this minute, Binance's by its last post over the floor.
      const heardAt = quote.map((q) => (q?.[2] === undefined ? t : Math.min(t, q[2] + LAST_POST)));
      const fresh = quote.map((q, s) => !!q && t <= heardAt[s] + guard.max_age && t <= q[0] + (s === 1 ? l.witness : l.signed) && (s === 2 || q[0] >= opened));
      const votes = quote.map((q, s) => (fresh[s] && trades[s] ? q[1] : null));
      let { reason, price } = vote(votes, l.gap, l.spread);
      if (price && [0, 2].some((s) => votes[s] === null && quote[s] && (s === 0 || t <= quote[s][0] + RESTING) && gapBps(price, quote[s][1]) > SPLIT)) [reason, price, splits] = [9, null, splits + 1];
      // The contract's own words: too few votes is "not trading" if a signed feed whose market is open
      // holds a price in time and has only not moved, else "stale".
      if (reason === 5 && [0, 2].some((s) => fresh[s] && !trades[s] && (s === 0 || regular !== null))) reason = 24;
      if (corpus) {
        const mask = votes.reduce((m, v, s) => m | ((v !== null) << s), 0);
        const apart = votes.filter((v) => v !== null);
        const gap = apart.length > 1 ? gapBps(Math.max(...apart), Math.min(...apart)) : -1;
        const kind = [symbol, reason, regular !== null, mask, gap < 0 ? "" : gap <= l.gap / 2 ? "near" : gap <= l.gap ? "in" : gap <= l.spread ? "wide" : "out"].join();
        if (kept((seen[kind] = (seen[kind] ?? 0) + 1))) {
          corpus.push({
            stock: symbol, t, stretch_open: opened, regular_open: regular ?? 0, last_regular_open: lastRegularOpen(t) ?? 0,
            // Primary, witness, check: [time, price, confirmed] as each held it, and when the source last moved.
            quotes: quote.map((q, s) => (q ? [q[0], units(q[1]), heardAt[s]] : null)),
            moved: moved.map((m, s) => m[movedAt[s](t)] ?? 0),
            reason, price: price ? units(price) : 0,
          });
        }
      }
      sum[reason] = (sum[reason] ?? 0) + 1;
      if (!reason) priced++;
      // The minutes a lender cares about most: the stock itself moved 3% or more in the last half hour
      // on Binance, the one source that trades all the time.
      const [now, then] = [market[symbol][latest[symbol](t)], market[symbol][before[symbol](t - 1800)]];
      const change = now && then && t <= now[0] + 3600 ? now[1] / then[1] - 1 : 0;
      const way = change <= -0.03 ? "falling" : change >= 0.03 ? "rising" : null;
      if (way) count[way][reason] = (count[way][reason] ?? 0) + 1;
      gone[symbol] = reason ? gone[symbol] + 1 : 0;
      if (gone[symbol] > outage[symbol].minutes) outage[symbol] = { minutes: gone[symbol], until: new Date(t * 1000).toISOString(), reason };
      held[symbol] = way && reason ? held[symbol] + 1 : 0;
      if (held[symbol] > longest.minutes) longest = { minutes: held[symbol], symbol, until: new Date(t * 1000).toISOString() };
      if (reason === 9 && !stopped[symbol]) stops++;
      stopped[symbol] = reason === 9;
    }
    all[0] += priced === SYMBOLS.length;
    all[1]++;
  }
  const share = (c, stocks = SYMBOLS.length) => {
    const all = Object.values(c).reduce((a, b) => a + b, 0);
    return { minutes: all / stocks, priced_pct: pct(c[0] ?? 0, all), refused_pct: Object.fromEntries(Object.entries(c).filter(([r]) => r !== "0").map(([r, n]) => [r, pct(n, all)])) };
  };
  return {
    regular: { ...share(count.regular), all_seven_pct: pct(...together.regular) },
    extended: { ...share(count.extended), all_seven_pct: pct(...together.extended) },
    moving_3pct_in_30min: { falling: share(count.falling, 1), rising: share(count.rising, 1), longest_without_price: longest },
    longest_outage: outage,
    mismatches: stops,
    taken_for_a_split: splits,
  };
}
const pct = (a, b) => Math.round((a / b) * 100_000) / 1000;
const quantile = (xs, q) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))];
const spread = (xs) => ({ median: quantile(xs, 0.5), p90: quantile(xs, 0.9), max: quantile(xs, 1) });

/** How long a source takes to move after 09:30, and how long it stays still inside an open stretch. */
function stillness(times, opened) {
  const first = [];
  for (let t = FROM; t < TO; t += 1800) if (regularOpen(t) === t) first.push(times.find((x) => x >= t) - t);
  let longest = 0;
  for (let i = 1; i < times.length; i++) if (times[i - 1] >= FROM && opened(times[i]) !== null && opened(times[i - 1]) === opened(times[i])) longest = Math.max(longest, times[i] - times[i - 1]);
  return { days: first.length, first_move_after_0930_s: spread(first.filter(Number.isFinite)), longest_still_s: longest };
}
/** How long after each reopening of the 24/5 session (a weekend, a holiday) the first move comes. */
function reopenings(times) {
  const waits = [];
  for (let t = FROM; t < TO; t += 1800) if (stretchOpen(t) === t) waits.push(times.find((x) => x >= t) - t);
  return { count: waits.length, first_move_s: spread(waits.filter(Number.isFinite)) };
}
/** Weekends and holidays as if the calendar did not know them: on how many did a feed bring a changed
 *  price between 09:30 and 16:00 New York, and on how many did the contract count it as trading? */
function closedDays(feed) {
  const inHours = (times, day) => times.some((t) => t >= instant(day, 570) && t < instant(day, 960));
  const out = { days: 0, changed_price: 0, counted_as_trading: 0 };
  const [any, counted] = [moves(feed, false), moves(feed)];
  for (let day = newYork(FROM).day + 1; instant(day, 960) < TO; day++) {
    if (isTradingDay(day)) continue;
    out.days++;
    if (inHours(any, day)) out.changed_price++;
    if (inHours(counted, day)) out.counted_as_trading++;
  }
  return out;
}
/** How far the signed price was from Binance's, in open minutes. */
function gaps(feed) {
  const all = [];
  for (const symbol of SYMBOLS) {
    const witness = witnessAt(DEPLOYED.floor).rows;
    const a = cursor(feed[symbol].map(([t]) => t)), b = cursor(witness[symbol].map(([, , mark]) => mark));
    for (let t = FROM; t < TO; t += 300) {
      const [p, w] = [feed[symbol][a(t)], witness[symbol][b(t)]];
      if (stretchOpen(t) !== null && p && w && t <= w[2] + LAST_POST + guard.max_age && t <= w[0] + DEPLOYED.witness && (feed !== check || regularOpen(t) !== null)) all.push(gapBps(p[1], w[1]));
    }
  }
  return { ...spread(all), p99: quantile(all, 0.99) };
}

const corpus = [];
const out = {
  window: { from: new Date(FROM * 1000).toISOString(), to: new Date(TO * 1000).toISOString() },
  rounds: { base: Object.values(primary).flat().length, arbitrum: Object.values(check).flat().length, binance_candles: Object.values(market).flat().length },
  limits: DEPLOYED,
  deployed: replay(DEPLOYED, corpus),
  gap_bps: Object.fromEntries([50, 100, 200, 300].map((gap) => [gap, replay({ ...DEPLOYED, gap })])),
  spread_bps: Object.fromEntries([100, 150, 200, 300, 500, 1000, 10_000].map((spread) => [spread, replay({ ...DEPLOYED, spread })])),
  witness_max_age: Object.fromEntries([600, 1800, 3600, 7200].map((w) => [w, replay({ ...DEPLOYED, witness: w })])),
  no_witness: replay({ ...DEPLOYED, witness: -1 }),
  witness_floor_usd: Object.fromEntries([0, 250, 500, 1000, 2500, 5000].map((floor) => [floor, replay({ ...DEPLOYED, floor })])),
  max_still: Object.fromEntries([3600, 14400, 43200].map((still) => [still, replay({ ...DEPLOYED, still })])),
  gap_to_binance_bps: { base: gaps(primary), arbitrum: gaps(check) },
  stillness: { base: stillness(movedOf[0], stretchOpen), arbitrum: stillness(movedOf[2], regularOpen) },
  reopenings: { base: reopenings(movedOf[0]) },
  closed_days: { base: closedDays(primary), arbitrum: closedDays(check) },
  evening_trading: Object.fromEntries(SYMBOLS.map((s) => [s, { no_trade_pct: pct(quiet[s].filter((v) => !v).length, quiet[s].length), median_usd: Math.round(quantile(quiet[s], 0.5)) }])),
  round_age_s: Object.fromEntries([["base", primary], ["arbitrum", check]].map(([k, f]) => [k, Math.max(...Object.values(f).flatMap((r) => r.slice(1).map(([t], i) => (stretchOpen(t) !== null && stretchOpen(t) === stretchOpen(r[i][0]) ? t - r[i][0] : 0))))])),
};
writeFileSync(new URL("./data/limits.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
// One case a line, so a change in the sample reads as a change of lines.
const cases = corpus.map((c) => " " + JSON.stringify(c)).join(",\n");
writeFileSync(new URL("./data/corpus.json", import.meta.url), `{"window": ${JSON.stringify(out.window)}, "limits": ${JSON.stringify(DEPLOYED)}, "cases": [\n${cases}\n]}\n`);
console.log(JSON.stringify(out, null, 1));
