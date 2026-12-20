// How far the seven Coinbase NAV feeds moved over each weekend in the recorded history
// (tools/data/feed-history.json, every Chainlink round on Base, 30 Nov to 12 Dec 2026): the last
// round before Friday 20:00 New York against the first round after the Sunday 20:00 reopening.
// This is the jump a lender that withholds the price over the weekend takes at once at the reopen.
// No network. For every closure since 5 Aug 2026 (and a 24/7 price to compare with), see
// closures.mjs (npm run closures); this one stays for the recorded 12-day file.
//
//   node tools/weekend.mjs
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Weekends inside [from, to): [Friday 20:00 New York, Sunday 20:00 New York] in unix seconds (EST, UTC-5). */
export function weekends(from, to) {
  const out = [];
  // Saturday 01:00 UTC is Friday 20:00 New York in winter (the recorded window is all EST).
  for (let t = Math.floor(from / 86400) * 86400; t < to; t += 86400) {
    const day = new Date(t * 1000).getUTCDay();
    if (day === 6) out.push([t + 3600, t + 2 * 86400 + 3600]);
  }
  return out.filter(([close, open]) => close >= from && open < to);
}

/** Per stock and for the equal-weight index: the move from the last round at or before `close` to the first at or after `open`. */
export function weekendMove(series, close, open) {
  const rows = {};
  for (const [sym, rounds] of Object.entries(series)) {
    const s = [...rounds].sort((a, b) => a.updatedAt - b.updatedAt);
    const before = s.filter((r) => r.updatedAt <= close).at(-1);
    const after = s.find((r) => r.updatedAt >= open);
    if (before && after) rows[sym] = Number(after.answer) / Number(before.answer) - 1;
  }
  const moves = Object.values(rows);
  return { stocks: rows, index: moves.reduce((a, b) => a + b, 0) / moves.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const h = JSON.parse(readFileSync(new URL("./data/feed-history.json", import.meta.url), "utf8"));
  const from = Date.parse(h.summary.window.from) / 1000;
  const to = Date.parse(h.summary.window.to) / 1000;
  const pct = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;
  for (const [close, open] of weekends(from, to)) {
    const m = weekendMove(h.series, close, open);
    console.log(`Weekend ${new Date(close * 1000).toISOString()} -> ${new Date(open * 1000).toISOString()}`);
    console.log(`  equal-weight index ${pct(m.index)}`);
    for (const [s, x] of Object.entries(m.stocks)) console.log(`  ${s.padEnd(5)} ${pct(x)}`);
  }
}
