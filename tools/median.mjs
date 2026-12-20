// How the Binance relay's median rule (tools/binance.mjs) differs from posting the newest traded
// close, minute by minute over the last 14 days of Binance bStocks one-minute candles. For each
// minute it computes both posts from the candles a relay would have seen, and lists every minute
// where the newest close was more than 3% (the guard's band) from the median: the minutes one
// trade could have set the backup price on its own. Public data, no key.
//
//   node tools/median.mjs [days]       writes tools/data/binance-median.json
import { writeFileSync } from "node:fs";
import { BINANCE_API, pair, postFrom } from "./binance.mjs";
import { SOURCES } from "./feeds.mjs";

const DAYS = Number(process.argv[2] ?? 14);
const end = Math.floor(Date.now() / 60_000) * 60_000;
const start = end - DAYS * 86_400_000;
const LOOK = 360; // the minutes a relay reads (readBinance)
const usd = (u) => Number(u) / 1e8;
const stocks = {};
const events = [];
for (const s of SOURCES.index.feeds.map((f) => f.symbol)) {
  const ks = [];
  for (let t = start - LOOK * 60_000; t < end; ) {
    const r = await fetch(`${BINANCE_API}/api/v3/klines?symbol=${pair(s)}&interval=1m&startTime=${t}&limit=1000`).then((r) => r.json());
    if (!Array.isArray(r) || !r.length) break;
    ks.push(...r);
    t = Number(r.at(-1)[0]) + 60_000;
  }
  const d = [];
  for (let i = LOOK; i < ks.length; i++) {
    const now = Number(ks[i][0]);
    if (now < start || now >= end) continue;
    const win = ks.slice(i - LOOK, i);
    const m = postFrom(win, now, "median");
    const l = postFrom(win, now, "last");
    if (!m || !l) continue;
    const bps = Math.abs(usd(l.price) / usd(m.price) - 1) * 1e4;
    d.push(bps);
    if (bps > 300) {
      const k = win.at(-1)[0] === ks[i - 1][0] ? ks[i - 1] : win.findLast((x) => Number(x[8]) > 0);
      events.push({ stock: s, minute: new Date(now).toISOString(), newest: usd(l.price), median: usd(m.price), trades: Number(k[8]), quoteVolume: Math.round(Number(k[7])) });
    }
  }
  d.sort((a, b) => a - b);
  const q = (p) => Math.round(d[Math.floor(p * (d.length - 1))] * 10) / 10;
  stocks[s] = { minutes: d.length, medianBps: q(0.5), p99Bps: q(0.99), maxBps: q(1), over3pct: d.filter((x) => x > 300).length };
}
const out = {
  window: { from: new Date(start).toISOString(), to: new Date(end).toISOString() },
  rule: "median close of the last 5 traded 1m candles vs the newest traded close; bps = |newest / median - 1|",
  stocks,
  over3pct: events,
};
writeFileSync(new URL("./data/binance-median.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log(JSON.stringify(out, null, 1));
