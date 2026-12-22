// Replays Chainlink history to choose the vault's freshness rule. Reproducible: it reads every
// round of the seven MAG7 NAV feeds on Base mainnet in a window (getRoundData, walking back from
// the latest round) and measures, minute by minute over the hours the US-equity feeds are live,
// how often each candidate rule would let the index trade.
//
//   node history.mjs [fromISO] [toISO]     default: two ordinary weeks, Sun 29 Nov 20:00 to Fri 11 Dec 20:00 New York
//
// Writes data/feed-history.json (every round read, and the summary). The window must be in EST
// (UTC-5) and hold no NYSE holiday, which keeps the session arithmetic here to "Sunday 20:00 to
// Friday 20:00 New York"; the contract carries the full calendar.
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { mkdirSync, writeFileSync } from "node:fs";
import { SOURCES, endpoints } from "./feeds.mjs";

const FROM = Date.parse(process.argv[2] ?? "2026-11-30T01:00:00Z") / 1000;
const TO = Date.parse(process.argv[3] ?? "2026-12-12T01:00:00Z") / 1000;
const client = createPublicClient({ chain: base, transport: http(endpoints(SOURCES.index)[0]) });
const ABI = [
  { name: "latestRoundData", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }] },
  { name: "getRoundData", type: "function", stateMutability: "view", inputs: [{ type: "uint80" }], outputs: [{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }] },
  { name: "description", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
];

async function rounds(feed) {
  const [latest] = await client.readContract({ address: feed, abi: ABI, functionName: "latestRoundData" });
  const phase = latest >> 64n;
  let agg = latest & ((1n << 64n) - 1n);
  const out = [];
  for (;;) {
    const ids = [];
    for (let i = 0n; i < 100n && agg - i >= 1n; i++) ids.push((phase << 64n) | (agg - i));
    if (ids.length === 0) break;
    const res = await client.multicall({ contracts: ids.map((id) => ({ address: feed, abi: ABI, functionName: "getRoundData", args: [id] })) });
    let done = false;
    for (const r of res) {
      if (r.status !== "success") { done = true; break; }
      const [id, answer, , updatedAt] = r.result;
      const t = Number(updatedAt);
      if (t < FROM - 7 * 86400) { done = true; break; } // keep a week before the window for "last price"
      out.push({ round: id.toString(), answer: answer.toString(), updatedAt: t });
    }
    if (done) break;
    agg -= BigInt(ids.length);
  }
  return out.reverse();
}

// Feed hours in an EST window with no holiday: open from Sunday 20:00 to Friday 20:00 New York.
function feedOpen(t) {
  const ny = new Date((t - 5 * 3600) * 1000);
  const wd = ny.getUTCDay(); // 0 Sunday
  const evening = ny.getUTCHours() >= 20;
  return evening ? wd >= 0 && wd <= 4 : wd >= 1 && wd <= 5;
}
// Start of the unbroken stretch: the last Sunday 20:00 New York.
function stretchOpen(t) {
  const ny = new Date((t - 5 * 3600) * 1000);
  const back = (ny.getUTCDay() + 7 - 0) % 7; // days since Sunday
  const sunday = Date.UTC(ny.getUTCFullYear(), ny.getUTCMonth(), ny.getUTCDate() - back, 20) / 1000 + 5 * 3600;
  return sunday <= t ? sunday : sunday - 7 * 86400;
}

const series = {};
for (const f of SOURCES.index.feeds) {
  const desc = await client.readContract({ address: f.feed, abi: ABI, functionName: "description" });
  if (desc !== f.description) throw new Error(`${f.symbol}: description ${desc}`);
  series[f.symbol] = await rounds(f.feed);
  console.log(f.symbol, desc, series[f.symbol].length, "rounds");
}

const lastAt = (s, t) => {
  let lo = 0, hi = s.length - 1, ans = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m].updatedAt <= t) { ans = s[m].updatedAt; lo = m + 1; } else hi = m - 1; }
  return ans;
};
const ages = [3600, 7200, 4 * 3600];
const count = { minutes: 0, session: 0, ...Object.fromEntries(ages.map((a) => [`age<=${a / 3600}h`, 0])) };
let firstReopenLag = [];
for (let t = FROM; t < TO; t += 60) {
  if (!feedOpen(t)) continue;
  count.minutes++;
  const lasts = Object.values(series).map((s) => lastAt(s, t) ?? 0);
  const oldest = Math.min(...lasts);
  for (const a of ages) if (t - oldest <= a) count[`age<=${a / 3600}h`]++;
  if (oldest >= stretchOpen(t)) count.session++;
}
// How long after each Sunday 20:00 reopen until all seven had a new round.
for (let s = stretchOpen(FROM); s < TO; s += 7 * 86400) {
  if (s < FROM) continue;
  const firsts = Object.values(series).map((r) => (r.find((x) => x.updatedAt >= s) ?? { updatedAt: Infinity }).updatedAt);
  firstReopenLag.push({ reopen: new Date(s * 1000).toISOString(), allSevenAfterSeconds: Math.max(...firsts) - s });
}
const pct = (n) => `${((100 * n) / count.minutes).toFixed(1)}%`;
const summary = {
  window: { from: new Date(FROM * 1000).toISOString(), to: new Date(TO * 1000).toISOString() },
  rounds: Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.filter((r) => r.updatedAt >= FROM && r.updatedAt < TO).length])),
  feedHourMinutes: count.minutes,
  tradable: {
    ...Object.fromEntries(ages.map((a) => [`every price <= ${a / 3600}h old`, pct(count[`age<=${a / 3600}h`])])),
    "every price set this session (Orbit7 rule, relayer live)": pct(count.session),
  },
  firstReopenLag,
};
console.log(JSON.stringify(summary, null, 2));
mkdirSync("data", { recursive: true });
writeFileSync("data/feed-history.json", JSON.stringify({ summary, series }, null, 1));
