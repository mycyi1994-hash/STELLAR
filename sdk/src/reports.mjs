// Signed Chainlink reports, as the nodes made them.
//
// A Chainlink price on Base or Arbitrum was put there by a `transmit` transaction whose calldata
// holds the report and the signatures of the nodes that made it. This module finds that transaction
// for a round, takes the report out of it, and gives it in the form `orbit7-signed` accepts. The
// signatures are checked by the contract, so nothing here has to be trusted.
//
// Plain JSON-RPC and no dependencies, so it runs in Node and in a browser.
import { SOURCES, endpoints } from "./feeds.mjs";

const TRANSMIT = "b1dc65a4"; // transmit(bytes32[3],bytes,bytes32[],bytes32[],bytes32)
export const NEW_TRANSMISSION = "0xc797025feeeaf2cd924c99e9205acb8ec04d5cad21c41ce637a38fb6dee6016a";
const SELECTOR = {
  aggregator: "0x245a7bfc",
  latestRoundData: "0xfeaf968c",
  getRoundData: "0x9a6fc8f5",
  latestConfigDetails: "0x81ff7048",
};
let id = 0;
async function ask(url, method, params) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  const j = await r.json().catch(() => ({ error: { message: `HTTP ${r.status}` } }));
  if (j.error || j.result === undefined) throw new Error(`${method}: ${j.error?.message ?? `HTTP ${r.status}`}`);
  return j.result;
}

/** A JSON-RPC call on a source's chain, from the first endpoint that answers. Public endpoints turn
 *  callers away in bursts, so the list is tried again after 1, 2, 4 and 8 seconds. */
export async function rpc(source, method, params) {
  const failed = new Set();
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, 2 ** (i - 1) * 1000 * (0.7 + Math.random() * 0.6)));
    for (const url of endpoints(SOURCES[source])) {
      try {
        const r = await ask(url, method, params);
        // A node that has not seen the block or transaction yet, or no longer has it, says null.
        if (r !== null) return r;
        failed.add("nothing there");
      } catch (e) {
        failed.add(`${new URL(url).host}: ${e.message}`);
      }
    }
  }
  throw new Error([...failed].join("; "));
}

const hex = (n) => "0x" + BigInt(n).toString(16);
const words = (data) => data.replace(/^0x/, "").match(/.{64}/g) ?? [];
const call = (source, to, data, block = "latest") => rpc(source, "eth_call", [{ to, data }, block]);

/** The contract behind a feed's proxy: the one the nodes sign for. */
export const aggregator = async (source, feed) => "0x" + words(await call(source, feed, SELECTOR.aggregator))[0].slice(24);

/** { digest, count } of the node list a feed's contract uses now. */
export async function config(source, aggregator) {
  const [count, , digest] = words(await call(source, aggregator, SELECTOR.latestConfigDetails));
  return { count: Number("0x" + count), digest };
}

const roundOf = ([round, answer, startedAt, updatedAt]) => ({
  round: BigInt("0x" + round),
  price: BigInt.asIntN(256, BigInt("0x" + answer)),
  time: Number("0x" + startedAt),
  updatedAt: Number("0x" + updatedAt),
});

/** A feed's newest round, or one by its number: { round, price, time, updatedAt }. `time` is when the
 *  nodes observed the price, which is what the report says; `updatedAt` when it reached the chain. */
export async function round(source, feed, number) {
  const data = number === undefined ? SELECTOR.latestRoundData : SELECTOR.getRoundData + BigInt(number).toString(16).padStart(64, "0");
  return roundOf(words(await call(source, feed, data)));
}

/** The newest round a feed had at `time`. */
export async function roundAt(source, feed, time) {
  const last = await round(source, feed);
  if (last.updatedAt <= time) return last;
  const phase = (last.round >> 64n) << 64n;
  // The newest round known to be early enough, and the oldest known to be too late.
  let [early, late] = [null, last];
  let [low, high] = [phase, last.round];
  while (high - low > 1n) {
    const middle = (low + high) >> 1n;
    const r = await round(source, feed, middle);
    if (r.updatedAt <= time) [early, low] = [r, middle];
    else [late, high] = [r, middle];
  }
  if (!early) throw new Error(`the feed has no round before ${late.updatedAt}`);
  return early;
}

const block = async (source, number) => {
  const b = await rpc(source, "eth_getBlockByNumber", [number === undefined ? "latest" : hex(number), false]);
  return { number: Number(b.number), time: Number(b.timestamp) };
};

/** How far from the block an event is searched for. Arbitrum's own endpoint searches ten million blocks
 *  at once; Base's allow fifty to a hundred. */
const MARGIN = { index: 24, check: 4_000_000 };

/** The first and last block to search for something that happened at `time`: walk there from the
 *  newest block, at the pace blocks were made between the last two looked at. */
async function around(source, time) {
  const head = await block(source);
  const near = MARGIN[source];
  let here = head;
  let pace = 1_000 / Math.max(1, head.time - (await block(source, head.number - 1_000)).time);
  for (let i = 0; i < 40 && Math.abs(here.time - time) * pace > near / 2; i++) {
    const step = Math.round((time - here.time) * pace) || Math.sign(time - here.time);
    const next = await block(source, Math.max(1, Math.min(head.number, here.number + step)));
    if (next.time !== here.time) pace = (next.number - here.number) / (next.time - here.time);
    here = next;
  }
  return [Math.max(0, here.number - near), Math.min(head.number, here.number + near)];
}

/** The transaction that put a round on the chain. */
async function transmission(source, address, r) {
  const number = r.round & ((1n << 64n) - 1n); // the proxy's round id is phase << 64 | round
  const [from, to] = await around(source, r.updatedAt);
  const logs = await rpc(source, "eth_getLogs", [
    { address, fromBlock: hex(from), toBlock: hex(to), topics: [NEW_TRANSMISSION, "0x" + number.toString(16).padStart(64, "0")] },
  ]);
  if (!logs.length) throw new Error(`no transmission of round ${number} by ${address} in blocks ${from} to ${to}`);
  return logs[0].transactionHash;
}

/** The report inside a transaction's calldata: { context, report, signatures } as hex strings. */
export function reportIn(input) {
  const data = input.replace(/^0x/, "");
  // Nodes send it through a forwarder, so `transmit` is not always the outermost call.
  const at = data.indexOf(TRANSMIT);
  if (at < 0) throw new Error("not a transmit transaction");
  const body = data.slice(at + 8);
  const w = (i) => body.slice(i * 64, i * 64 + 64);
  const n = (i) => Number("0x" + w(i));
  const context = body.slice(0, 192);
  const list = (offset) => Array.from({ length: n(offset / 32) }, (_, i) => w(offset / 32 + 1 + i));
  const reportAt = n(3) / 32;
  const report = body.slice((reportAt + 1) * 64, (reportAt + 1) * 64 + n(reportAt) * 2);
  const [rs, ss, vs] = [list(n(4)), list(n(5)), w(6)];
  return { context, report, signatures: rs.map((r, i) => r + ss[i] + vs.slice(i * 2, i * 2 + 2)) };
}

/** What a report says: { price, time, low, high, observations }, prices with 8 decimals. */
export function contents(report) {
  const w = words(report).map((x) => BigInt("0x" + x));
  const observations = w.slice(5, 5 + Number(w[4]));
  return { price: observations[observations.length >> 1], time: Number(w[0]), low: observations[0], high: observations.at(-1), observations };
}

/** The signed report of a round (the newest by default), with where it came from. */
export async function signedReport(source, feed, r) {
  r ??= await round(source, feed);
  const address = await aggregator(source, feed);
  const tx = await transmission(source, address, r);
  const { input } = await rpc(source, "eth_getTransactionByHash", [tx]);
  const signed = reportIn(input);
  const says = contents(signed.report);
  if (says.price !== r.price || says.time !== r.time) throw new Error(`transaction ${tx} carries another report`);
  return { ...signed, tx, price: says.price, time: says.time };
}

const bytes = (h) => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));

/** A signed report as the contract's `Report`, for the Stellar SDK. */
export const toContract = (asset, r) => {
  const b = globalThis.Buffer ? (h) => Buffer.from(h, "hex") : bytes;
  return { asset, context: b(r.context), report: b(r.report), signatures: r.signatures.map(b) };
};
