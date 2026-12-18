// Chooses the vault's price-guard limits from history. Reproducible: it reads every round of the
// check feeds (US stock price, Arbitrum) for the same window as data/feed-history.json (the index
// NAV feeds on Base, from `npm run history`) and replays both minute by minute over the hours the
// feeds are live. For each minute it takes the largest gap between the two prices across the seven
// stocks, and the age of the oldest check price.
//
//   node gap.mjs        writes data/gap-history.json
import { readFileSync, writeFileSync } from "node:fs";
import { SOURCES } from "./feeds.mjs";
import { checkFeeds, clientFor, lastAt, roundsSince } from "./chainlink.mjs";

const hist = JSON.parse(readFileSync("data/feed-history.json", "utf8"));
const FROM = Date.parse(hist.summary.window.from) / 1000;
const TO = Date.parse(hist.summary.window.to) / 1000;

// Same session arithmetic as history.mjs: an EST window with no NYSE holiday.
function feedOpen(t) {
  const ny = new Date((t - 5 * 3600) * 1000);
  const wd = ny.getUTCDay();
  return ny.getUTCHours() >= 20 ? wd <= 4 : wd >= 1 && wd <= 5;
}
function regularHours(t) {
  const ny = new Date((t - 5 * 3600) * 1000);
  const wd = ny.getUTCDay();
  const m = ny.getUTCHours() * 60 + ny.getUTCMinutes();
  return wd >= 1 && wd <= 5 && m >= 570 && m < 960;
}

const src = SOURCES.check;
const client = clientFor(src);
await checkFeeds(client, src.feeds);
const check = {};
for (const f of src.feeds) {
  check[f.symbol] = await roundsSince(client, f.feed, FROM - 7 * 86400);
  console.log(f.symbol, f.description, check[f.symbol].filter((r) => r.updatedAt >= FROM).length, "rounds in window");
}

const limits = [100, 200, 300, 500, 800];
const rows = { regular: [], extended: [] };
let maxCheckAge = 0;
for (let t = FROM; t < TO; t += 60) {
  if (!feedOpen(t)) continue;
  let gap = 0;
  let oldest = Infinity;
  for (const s of Object.keys(check)) {
    const n = lastAt(hist.series[s], t);
    const c = lastAt(check[s], t);
    if (!n || !c) continue;
    gap = Math.max(gap, Math.abs(Number(n.answer) / Number(c.answer) - 1) * 10_000);
    oldest = Math.min(oldest, c.updatedAt);
  }
  maxCheckAge = Math.max(maxCheckAge, t - oldest);
  rows[regularHours(t) ? "regular" : "extended"].push(gap);
}

const pctile = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};
const describe = (xs) => ({
  minutes: xs.length,
  gapBps: { p50: pctile(xs, 50), p90: pctile(xs, 90), p99: pctile(xs, 99), max: Math.round(Math.max(...xs)) },
  blockedShare: Object.fromEntries(limits.map((l) => [`limit ${l} bps`, `${((100 * xs.filter((g) => g > l).length) / xs.length).toFixed(2)}%`])),
});
const summary = {
  window: hist.summary.window,
  note: "gap = largest |index NAV / check price - 1| across the seven stocks, per minute of feed hours",
  regularHours: describe(rows.regular),
  overnightAndExtended: describe(rows.extended),
  oldestCheckPriceDuringFeedHoursHours: +(maxCheckAge / 3600).toFixed(1),
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync("data/gap-history.json", JSON.stringify({ summary, check }, null, 1));
