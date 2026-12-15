// Builds web/public/history.json for the app's charts: every 15 minutes over the last 30 days, the
// price of each stock from its Chainlink tokenized-stock NAV feed on Base (the index source), the
// same stock's Chainlink US price feed on Arbitrum (the check source the vault compares against),
// and the sMAG7 NAV the index prices give with the vault's current units (NAV = sum of units x
// price, the same sum the vault computes). Before the vault's launch the NAV line is what the index
// would have been with the launch units; the file records the launch time so the app can mark it.
// `sessions` are the open stretches over the window, read from the MarketClock contract
// (status_at), so the app can shade the hours the vault refuses to fill.
//
//   node chart.mjs            CHART_DAYS (default 30) and CHART_STEP seconds (default 900)
//
// The Pages workflow runs it before every build, and on a schedule, so the chart stays current.
import { mkdirSync, writeFileSync } from "node:fs";
import { SOURCES } from "./feeds.mjs";
import { clientFor, lastAt, roundsSince } from "./chainlink.mjs";
import { client, deployment } from "./stellar.mjs";

const DAYS = Number(process.env.CHART_DAYS ?? 30);
const STEP = Number(process.env.CHART_STEP ?? 900);
const UNIT_SCALE = 10n ** 12n;

const now = Math.floor(Date.now() / 1000);
const from = Math.floor((now - DAYS * 86400) / STEP) * STEP;

const d = deployment();
const vault = await client(d, d.contracts.vault);
const components = (await vault.components()).result;
const units = Object.fromEntries(components.map((c) => [c.symbol, BigInt(c.units)]));

const src = SOURCES.index;
const cl = clientFor(src);
const series = {};
for (const f of src.feeds) {
  if (!(f.symbol in units)) throw new Error(`${f.symbol} is not in the vault`);
  // A week before the window, so the first point has a last price even after a quiet weekend.
  series[f.symbol] = await roundsSince(cl, f.feed, from - 7 * 86400);
  process.stdout.write(`${f.symbol} ${series[f.symbol].length} rounds\n`);
}

// The check source, read the same way. Its feeds pause outside NYSE hours, so it looks back further.
const checkSeries = {};
try {
  const ccl = clientFor(SOURCES.check);
  for (const f of SOURCES.check.feeds) {
    checkSeries[f.symbol] = await roundsSince(ccl, f.feed, from - 10 * 86400);
    process.stdout.write(`${f.symbol} check ${checkSeries[f.symbol].length} rounds\n`);
  }
} catch (e) {
  console.warn(`check source unavailable, the chart shows the index only: ${e.shortMessage ?? e.message}`);
}

// Open stretches from the on-chain calendar: walk status_at from one boundary to the next.
const clock = await client(d, d.contracts.clock);
const sessions = [];
for (let x = from, guardN = 0; x < now + 14 * 86400 && guardN < 200; guardN++) {
  const st = (await clock.status_at({ t: BigInt(x) })).result;
  if (Number(st.state) === 0) {
    const end = Number(st.closes_at);
    sessions.push([Math.max(x, Number(st.stretch_open)), end]);
    x = end;
  } else {
    const next = Number(st.next_open);
    if (!next) break;
    x = next;
  }
}

const symbols = src.feeds.map((f) => f.symbol);
const t = [];
const nav = [];
const prices = Object.fromEntries(symbols.map((s) => [s, []]));
const hasCheck = symbols.every((s) => checkSeries[s]?.length);
const checks = Object.fromEntries(symbols.map((s) => [s, []]));
for (let x = from; x <= now; x += STEP) {
  const row = symbols.map((s) => lastAt(series[s], x));
  if (row.some((r) => r === null)) continue;
  const crow = hasCheck ? symbols.map((s) => lastAt(checkSeries[s], x)) : [];
  if (hasCheck && crow.some((r) => r === null)) continue;
  let sum = 0n;
  row.forEach((r, i) => {
    const p = BigInt(r.answer);
    sum += (units[symbols[i]] * p) / UNIT_SCALE;
    prices[symbols[i]].push(Number(p) / 1e8);
    if (hasCheck) checks[symbols[i]].push(Number(BigInt(crow[i].answer)) / 1e8);
  });
  t.push(x);
  nav.push(Number(sum) / 1e8);
}

const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
const out = {
  generated: now,
  source: src.name,
  step: STEP,
  launch: Math.floor(Date.parse(d.deployedAt) / 1000),
  t0: t[0],
  n: t.length,
  nav: nav.map((v) => round(v, 4)),
  prices: Object.fromEntries(symbols.map((s) => [s, prices[s].map((v) => round(v, 2))])),
  checkSource: hasCheck ? SOURCES.check.name : null,
  checks: hasCheck ? Object.fromEntries(symbols.map((s) => [s, checks[s].map((v) => round(v, 2))])) : null,
  sessions,
};
const dir = new URL("../web/public/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("history.json", dir), JSON.stringify(out));
console.log(`history.json: ${t.length} points from ${new Date(t[0] * 1000).toISOString()}, NAV now ${out.nav.at(-1)}, check ${hasCheck ? "yes" : "no"}, ${sessions.length} sessions`);
