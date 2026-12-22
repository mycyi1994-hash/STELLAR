// Checks the deployment without trusting us. Needs no key.
//
//   node verify.mjs
//
//  1. Code: each contract on testnet runs this repository's build. `npm run build:deployed` (Stellar
//     CLI 30.0.1) makes that build; without it the hashes are only printed.
//  2. Nodes: the signers each feed accepts are the ones Chainlink's own contract on Base or Arbitrum
//     uses, by its configuration digest, and no other list is announced.
//  3. Prices: each stored price is the round Chainlink's contract has, and the witness's is what
//     Binance's public candles give by the rule its source() states.
//  4. Rules: what the guard reads, and what it says now. The replay's guard has the same rules.
//
// The signatures are not checked here because the contract does that: it stores no Chainlink price
// without them. `node moments.mjs` shows it doing so.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { rpc } from "@stellar/stellar-sdk";
import { BINANCE_NAME, expectedAt, pair } from "./binance.mjs";
import { checkFeeds, clientFor } from "./chainlink.mjs";
import { explainCode, stateText } from "./explain.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { nodesOf } from "./nodes.mjs";
import { ROLES } from "./relay.mjs";
import { round } from "../sdk/src/reports.mjs";
import { client, deployment } from "./stellar.mjs";

const d = deployment();
const server = new rpc.Server(d.rpcUrl);
const read = (f) => (existsSync(f) ? readFileSync(f) : null);
const json = (name) => JSON.parse(read(new URL(`../deployments/${name}`, import.meta.url)) ?? "null");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const hex = (b) => Buffer.from(b).toString("hex");
const usd = (p) => `$${(Number(p) / 1e8).toFixed(2)}`;
let bad = 0;
const line = (ok, text) => {
  if (!ok) bad++;
  console.log(`  ${ok ? "ok " : "BAD"} ${text}`);
};
const same = (a, b) => JSON.stringify(a, (_, v) => (typeof v === "bigint" ? Number(v) : v)) === JSON.stringify(b, (_, v) => (typeof v === "bigint" ? Number(v) : v));

console.log("code");
const blend = json("blend-testnet.json");
const WASM = { primaryFeed: "signed", checkFeed: "signed", vault: "index", replayGuard: "guard" };
const all = { ...d.contracts, ...d.replay, ...(blend ? { navfeed: blend.navfeed } : {}) };
for (const [name, id] of Object.entries(all)) {
  if (name === "usd") continue; // Circle's
  const chain = sha(await server.getContractWasmByContractId(id));
  const wasm = WASM[name] ?? (name.endsWith("Stage") ? "stage" : name);
  const local = read(new URL(`../target/wasm32v1-none/release/orbit7_${wasm}.wasm`, import.meta.url));
  if (local) line(sha(local) === chain, `${name.padEnd(12)} ${id}  ${chain.slice(0, 16)}`);
  else console.log(`  ?   ${name.padEnd(12)} ${id}  ${chain.slice(0, 16)}  (nothing built to compare)`);
}

for (const { contract, source } of Object.values(ROLES).filter((r) => r.source)) {
  const feed = await client(d, d.contracts[contract]);
  const { feeds } = SOURCES[source];
  await checkFeeds(clientFor(SOURCES[source]), feeds);
  console.log(`\n${contract}: ${(await feed.source()).result}`);
  const quotes = (await feed.quotes({ assets: SYMBOLS })).result;
  await Promise.all(
    feeds.map(async (f, i) => {
      const [nodes, mine, next] = await Promise.all([nodesOf(source, f.feed), feed.nodes({ asset: f.symbol }), feed.next_nodes({ asset: f.symbol })]);
      const got = mine.result;
      const right = hex(got.digest) === nodes.digest && hex(got.aggregator) === nodes.aggregator && same(got.signers.map(hex), nodes.signers) && got.need === nodes.need;
      // The round number inside a report is the epoch, so find the round by its time.
      let r = await round(source, f.feed);
      while (r.time > Number(quotes[i].source_time)) r = await round(source, f.feed, r.round - 1n);
      const match = r.price === BigInt(quotes[i].price) && r.time === Number(quotes[i].source_time);
      return { right, match, r, announced: next.result ? ", ANOTHER LIST IS ANNOUNCED" : "", n: got };
    }),
  ).then((rows) =>
    rows.forEach((x, i) =>
      line(x.right && x.match, `${SYMBOLS[i].padEnd(6)}${usd(quotes[i].price).padStart(9)}  observed ${new Date(x.r.time * 1000).toISOString().slice(0, 19)}Z${x.match ? "" : `, the chain says ${usd(x.r.price)}`}  ${x.n.need} of ${x.n.signers.length} nodes${x.right ? "" : ", NOT Chainlink's"}${x.announced}`),
    ),
  );
}

const witness = await client(d, d.contracts.witness);
const label = (await witness.source()).result;
console.log(`\nwitness: ${label}`);
line(label === BINANCE_NAME, "the rule is the one relay.mjs follows");
line((await witness.poster()).result === d.keys.witness, `one poster, ${d.keys.witness}`);
for (const [i, q] of (await witness.quotes({ assets: SYMBOLS })).result.entries()) {
  const want = await expectedAt(SYMBOLS[i], q.round);
  const ok = !!want && want.price === BigInt(q.price) && want.sourceTime === BigInt(q.source_time);
  line(ok, `${SYMBOLS[i].padEnd(6)}${usd(q.price).padStart(9)}  ${ok ? `median of ${want.minutes} traded minutes` : want ? `${pair(SYMBOLS[i])} gives ${usd(want.price)}` : "no such candle"}`);
}

console.log("\nguard");
const guard = await client(d, d.contracts.guard);
const plain = ({ dollar, ...cfg }) => ({ ...cfg, dollar: Array.isArray(dollar?.values) ? { [dollar.tag]: dollar.values[0] } : (dollar?.tag ?? dollar) });
const sorted = (o) => (o && typeof o === "object" ? Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, sorted(v)])) : o);
const live = plain((await guard.config()).result);
line(same(sorted(live), sorted(d.guard)), "its sources and rules are the ones in deployments/testnet.json");
const again = plain((await (await client(d, d.replay.replayGuard)).config()).result);
const numbers = ({ max_gap_bps, max_age, signed_max_age, witness_max_age, max_still }) => ({ max_gap_bps, max_age, signed_max_age, witness_max_age, max_still });
line(same(numbers(again), numbers(live)), "the replay's guard has the same rules");
const NAMES = ["Coinbase", "Binance", "Arbitrum", "none"];
const [v, picks] = (await guard.verdict_and_sources({ assets: SYMBOLS })).result;
console.log(`  market ${stateText(v.market.state)}; ${v.reason ? `refuses, #${v.reason}: ${explainCode(v.reason)}` : "prices pass"}`);
picks.forEach((p, i) => console.log(`  ${SYMBOLS[i].padEnd(6)}${usd(v.prices[i]).padStart(9)}  price from ${NAMES[p.price]}, agreed by ${NAMES[p.check]}`));
if (d.guard.dollar.Checked) {
  const q = (await guard.dollar()).result;
  console.log(`  USDC $${(Number(q.price) / 1e8).toFixed(4)} on Reflector`);
}

const vault = await client(d, d.contracts.vault);
const n = (await vault.nav_info()).result;
console.log(`\nvault: ${n.live ? `sMAG7 ${usd(n.nav)}` : `no price now, #${n.blocked_by}`}`);
if (blend) {
  const p = (await (await client(d, blend.navfeed)).lastprice({ asset: { tag: "Stellar", values: [d.contracts.vault] } })).result;
  const cfg = (await (await client(d, blend.pool)).get_config()).result;
  line(cfg.oracle === blend.navfeed, `Blend pool ${blend.pool} reads NavFeed: ${p ? `sMAG7 ${usd(p.price)}` : "no price, so it lends nothing"}`);
}
console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
process.exit(bad ? 1 : 0);
