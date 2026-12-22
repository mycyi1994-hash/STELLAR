// Fetches the past moments the replay shows, with the reports Chainlink's nodes signed that day, and
// writes them to replays/moments.json. The contract tests, the replay on testnet and the app's first
// screen all read that file.
//
//   node replays.mjs
//
// Every report is the calldata of the transaction that put it on Base or Arbitrum (`tx`), and the
// contracts check its signatures again. The Binance prices are the witness's rule (binance.mjs)
// applied to Binance's public candles of that minute.
import { writeFileSync } from "node:fs";
import { SOURCES } from "./feeds.mjs";
import { BINANCE_API, pair, postFrom } from "./binance.mjs";
import { roundAt, round, signedReport } from "../sdk/src/reports.mjs";
import { nodesOf } from "./nodes.mjs";

const at = (s) => Date.parse(s) / 1000;
/** What happened, and the moments worth asking the guard about. */
const EVENTS = [
  {
    id: "tsla-false-drop",
    symbol: "TSLA",
    chart: ["2026-10-20T23:30Z", "2026-10-21T01:00Z"],
    moments: { before: "2026-10-20T23:55:00Z", wrong: "2026-10-21T00:05:00Z", after: "2026-10-21T00:45:00Z" },
  },
  {
    id: "amzn-false-jump",
    symbol: "AMZN",
    chart: ["2026-09-10T23:30Z", "2026-09-11T02:30Z"],
    moments: { before: "2026-09-10T23:55:00Z", wrong: "2026-09-11T00:05:00Z", after: "2026-09-11T03:00:00Z" },
  },
  {
    id: "amzn-real-drop",
    symbol: "AMZN",
    chart: ["2026-10-29T17:30Z", "2026-10-29T21:00Z"],
    moments: { before: "2026-10-29T18:30:00Z", dropped: "2026-10-29T20:20:00Z" },
  },
  {
    id: "tsla-weekend",
    symbol: "TSLA",
    chart: ["2026-10-23T22:00Z", "2026-10-26T02:00Z"],
    moments: { closed: "2026-10-24T15:00:00Z" },
  },
];

const klines = async (symbol, from, to) => {
  const out = [];
  for (let t = from * 1000; t < to * 1000; ) {
    const r = await fetch(`${BINANCE_API}/api/v3/klines?symbol=${pair(symbol)}&interval=1m&startTime=${t}&endTime=${to * 1000}&limit=1000`);
    if (!r.ok) throw new Error(`Binance: HTTP ${r.status}`);
    const page = await r.json();
    if (!page.length) break;
    out.push(...page);
    t = Number(page.at(-1)[6]) + 1;
  }
  return out;
};

const reports = {};
/** Keep a report once and give its name. */
async function keep(source, symbol, time) {
  const { feed } = SOURCES[source].feeds.find((f) => f.symbol === symbol);
  const r = await signedReport(source, feed, await roundAt(source, feed, time));
  const name = `${source}-${symbol}-${r.time}`;
  reports[name] = { asset: symbol, context: r.context, report: r.report, signatures: r.signatures, price: String(r.price), time: r.time, tx: r.tx };
  return name;
}

/** The signed prices of the chart's hours, as [time on chain, price]. */
async function line(symbol, from, to) {
  const { feed } = SOURCES.index.feeds.find((f) => f.symbol === symbol);
  let r = await roundAt("index", feed, from);
  const newest = (await round("index", feed)).round;
  const out = [[from, Number(r.price) / 1e8]];
  while (r.round < newest) {
    r = await round("index", feed, r.round + 1n);
    if (r.updatedAt > to) break;
    out.push([r.updatedAt, Number(r.price) / 1e8]);
  }
  return out;
}

const events = [];
for (const e of EVENTS) {
  const [from, to] = e.chart.map(at);
  const candles = await klines(e.symbol, from, to);
  const moments = [];
  for (const [name, iso] of Object.entries(e.moments)) {
    const time = at(iso);
    const [primary, check, k] = await Promise.all([keep("index", e.symbol, time), keep("check", e.symbol, time), klines(e.symbol, time - 6 * 3600, time)]);
    const w = postFrom(k, time * 1000);
    moments.push({ name, at: time, primary, check, witness: { price: String(w.price), time: Number(w.sourceTime) } });
  }
  // Every candle for a short chart, one in fifteen or so for a weekend.
  const step = Math.max(1, Math.round((to - from) / 60 / 300));
  const binance = candles.filter((_, i) => i % step === 0).map((c) => [Number(c[0]) / 1000 + 60, Number(c[4])]);
  events.push({ id: e.id, symbol: e.symbol, from, to, coinbase: await line(e.symbol, from, to), binance, moments });
}
// The nodes those reports have to be signed by.
const nodes = { index: {}, check: {} };
for (const source of ["index", "check"])
  for (const f of SOURCES[source].feeds) if (EVENTS.some((e) => e.symbol === f.symbol)) nodes[source][f.symbol] = await nodesOf(source, f.feed);
writeFileSync(new URL("../replays/moments.json", import.meta.url), JSON.stringify({ nodes, reports, events }, null, 1) + "\n");
for (const e of events)
  for (const m of e.moments)
    console.log(e.id.padEnd(16), m.name.padEnd(8), new Date(m.at * 1000).toISOString(), "signed", Number(reports[m.primary].price) / 1e8, new Date(reports[m.primary].time * 1000).toISOString().slice(5, 19), "check", Number(reports[m.check].price) / 1e8, "Binance", Number(m.witness.price) / 1e8);
