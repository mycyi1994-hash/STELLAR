// Chooses the guard's backup limits from history and replays the two-of-three rule. Reproducible:
// it reads Binance bStocks one-minute candles for the window of data/feed-history.json (Coinbase NAV
// on Base) and data/gap-history.json (Arbitrum check rounds), and replays minute by minute over the
// hours the feeds are live, as the guard would: a stock passes when two fresh sources are within
// 3%, the check source votes in regular hours only, and the backup is fresh while its last trade is
// at most `backup_max_age` old.
//
//   node backup-history.mjs    writes data/backup-history.json
import { readFileSync, writeFileSync } from "node:fs";
import { lastAt } from "./chainlink.mjs";
import { BINANCE_API, pair } from "./binance.mjs";

const hist = JSON.parse(readFileSync("data/feed-history.json", "utf8"));
const check = JSON.parse(readFileSync("data/gap-history.json", "utf8")).check;
const FROM = Date.parse(hist.summary.window.from) / 1000;
const TO = Date.parse(hist.summary.window.to) / 1000;
const SYMS = Object.keys(hist.series);
const LIMIT = 300;
const CHECK_MAX_AGE = 172800;

// Same session arithmetic as gap.mjs: an EST window with no NYSE holiday.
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
const gap = (a, b) => Math.abs(Number(a) / Number(b) - 1) * 10_000;

// Traded minutes only, as the relayer posts them: { updatedAt: close time, answer: close * 1e8 }.
const backup = {};
for (const s of SYMS) {
  backup[s] = [];
  for (let t = FROM - 6 * 3600; t < TO; t += 60_000) {
    const r = await fetch(`${BINANCE_API}/api/v3/klines?symbol=${pair(s)}&interval=1m&startTime=${t * 1000}&limit=1000`);
    if (!r.ok) throw new Error(`binance ${pair(s)} HTTP ${r.status}`);
    for (const k of await r.json()) {
      if (Number(k[8]) > 0) backup[s].push({ updatedAt: Math.floor(Number(k[6]) / 1000), answer: Math.round(Number(k[4]) * 1e8).toString() });
    }
  }
  console.log(s, pair(s), backup[s].length, "traded minutes");
}

const pctile = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};
const stats = (xs) => ({ p50: pctile(xs, 50), p90: pctile(xs, 90), p99: pctile(xs, 99), max: Math.round(Math.max(...xs)) });
const pct = (n, d) => `${((100 * n) / d).toFixed(2)}%`;

// Coinbase vs Binance gap (largest across the stocks) and Binance's oldest last trade, per minute.
const rows = { regular: { gap: [], age: [] }, outside: { gap: [], age: [] } };
for (let t = FROM; t < TO; t += 60) {
  if (!feedOpen(t)) continue;
  const r = rows[regular(t) ? "regular" : "outside"];
  let g = 0;
  let age = 0;
  for (const s of SYMS) {
    const p = lastAt(hist.series[s], t);
    const b = lastAt(backup[s], t);
    if (!p || !b) continue;
    g = Math.max(g, gap(p.answer, b.answer));
    age = Math.max(age, t - b.updatedAt);
  }
  r.gap.push(g);
  r.age.push(age / 60);
}

// The two-of-three rule for a range of backup ages: the share of minutes in which some stock has no
// agreeing pair (and of those, how many had fewer than two fresh sources).
function replay(backupMaxAge) {
  const out = { regular: [0, 0, 0], outside: [0, 0, 0] };
  for (let t = FROM; t < TO; t += 60) {
    if (!feedOpen(t)) continue;
    const r = out[regular(t) ? "regular" : "outside"];
    r[0]++;
    let blocked = false;
    let stale = false;
    for (const s of SYMS) {
      const p = lastAt(hist.series[s], t);
      const b = lastAt(backup[s], t);
      const c = lastAt(check[s], t);
      const votes = [p, b && t - b.updatedAt <= backupMaxAge ? b : null, regular(t) && c && t - c.updatedAt <= CHECK_MAX_AGE ? c : null];
      const fresh = votes.filter(Boolean);
      const pairs = [[0, 1], [0, 2], [1, 2]];
      if (!pairs.some(([i, j]) => votes[i] && votes[j] && gap(votes[i].answer, votes[j].answer) <= LIMIT)) {
        blocked = true;
        if (fresh.length < 2) stale = true;
      }
    }
    if (blocked) r[1]++;
    if (stale) r[2]++;
  }
  const show = ([n, b, s]) => ({ minutes: n, blocked: pct(b, n), fewerThanTwoFresh: pct(s, n) });
  return { regularHours: show(out.regular), outsideRegularHours: show(out.outside) };
}

const summary = {
  window: hist.summary.window,
  note: "backup = Binance bStocks <SYM>BUSDT, last traded 1m close; gap = largest |Coinbase NAV / Binance - 1| across the seven stocks, per minute of feed hours",
  coinbaseVsBinanceGapBps: { regularHours: stats(rows.regular.gap), outsideRegularHours: stats(rows.outside.gap) },
  oldestBinanceTradeMinutes: { regularHours: stats(rows.regular.age), outsideRegularHours: stats(rows.outside.age) },
  twoOfThreeAt3Percent: Object.fromEntries([600, 1800, 3600, 7200].map((a) => [`backup_max_age ${a / 60} min`, replay(a)])),
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync("data/backup-history.json", JSON.stringify({ summary }, null, 1) + "\n");
