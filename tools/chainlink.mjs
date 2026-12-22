// Reading Chainlink AggregatorV3 feeds with viem: the latest round of a set of feeds (after checking
// each feed's description) and every round of one feed back to a given time.
import { createPublicClient, fallback, http } from "viem";
import { endpoints } from "./feeds.mjs";

export const AGG_ABI = [
  {
    name: "latestRoundData",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }],
  },
  {
    name: "getRoundData",
    type: "function",
    stateMutability: "view",
    inputs: [{ type: "uint80" }],
    outputs: [{ type: "uint80" }, { type: "int256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint80" }],
  },
  { name: "decimals", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { name: "description", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
];

export function clientFor(source) {
  return createPublicClient({ chain: source.chain, transport: fallback(endpoints(source).map((url) => http(url, { retryCount: 1 }))) });
}

/** Throw unless every feed's on-chain description() and decimals() are what the list says. */
export async function checkFeeds(client, feeds) {
  const res = await client.multicall({
    contracts: feeds.flatMap((f) => [
      { address: f.feed, abi: AGG_ABI, functionName: "description" },
      { address: f.feed, abi: AGG_ABI, functionName: "decimals" },
    ]),
    allowFailure: false,
  });
  feeds.forEach((f, i) => {
    if (res[2 * i] !== f.description) throw new Error(`${f.symbol}: feed describes itself as "${res[2 * i]}"`);
    if (res[2 * i + 1] !== 8) throw new Error(`${f.symbol}: expected 8 decimals, got ${res[2 * i + 1]}`);
  });
}

/** Latest round of every feed: { symbol, price, time, updatedAt, round }. `time` is when the nodes observed
 *  the price, which is what their signed report says; `updatedAt` when it reached the chain. */
export async function readLatest(client, feeds) {
  const res = await client.multicall({
    contracts: feeds.map((f) => ({ address: f.feed, abi: AGG_ABI, functionName: "latestRoundData" })),
    allowFailure: false,
  });
  return feeds.map((f, i) => {
    const [round, price, startedAt, updatedAt] = res[i];
    if (price <= 0n) throw new Error(`${f.symbol}: non-positive answer ${price}`);
    return { symbol: f.symbol, price, time: Number(startedAt), updatedAt: Number(updatedAt), round };
  });
}

/** Every round of a feed updated at or after `from` (unix seconds), oldest first. */
export async function roundsSince(client, feed, from) {
  const [latest] = await client.readContract({ address: feed, abi: AGG_ABI, functionName: "latestRoundData" });
  const phase = latest >> 64n;
  let agg = latest & ((1n << 64n) - 1n);
  const out = [];
  for (;;) {
    const ids = [];
    for (let i = 0n; i < 100n && agg - i >= 1n; i++) ids.push((phase << 64n) | (agg - i));
    if (ids.length === 0) break;
    const res = await client.multicall({
      contracts: ids.map((id) => ({ address: feed, abi: AGG_ABI, functionName: "getRoundData", args: [id] })),
    });
    let done = false;
    for (const r of res) {
      if (r.status !== "success") {
        done = true;
        break;
      }
      const [id, answer, , updatedAt] = r.result;
      const t = Number(updatedAt);
      if (t < from) {
        done = true;
        break;
      }
      out.push({ round: id.toString(), answer: answer.toString(), updatedAt: t });
    }
    if (done) break;
    agg -= BigInt(ids.length);
  }
  return out.reverse();
}

/** The last round at or before t in a series from roundsSince, or null. */
export function lastAt(series, t) {
  let lo = 0;
  let hi = series.length - 1;
  let ans = null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (series[m].updatedAt <= t) {
      ans = series[m];
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}
