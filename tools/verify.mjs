// Checks the deployment without trusting us. Needs no key.
//  1. Code: each contract's wasm on testnet has the same SHA-256 as this repo's build (when target/
//     has one; otherwise it prints the on-chain hashes). The market contracts are deployed
//     unoptimized: run `npm run build:deployed` first (Stellar CLI 30.0.1), which reproduces every
//     deployed binary and leaves the market ones in target/.
//  2. Prices: for every price stored in the two PriceRelay contracts, it reads the same Chainlink
//     round on Base or Arbitrum and confirms the price and time are identical.
//  3. Guard: what the price guard sees right now. (USDC is Circle's contract, not ours: not compared.)
//
//   node verify.mjs
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { rpc } from "@stellar/stellar-sdk";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { AGG_ABI, checkFeeds, clientFor } from "./chainlink.mjs";
import { client, deployment } from "./stellar.mjs";

const d = deployment();
const sha = (b) => createHash("sha256").update(b).digest("hex");
const WASM = { clock: "orbit7_clock", indexRelay: "orbit7_oracle", checkRelay: "orbit7_oracle", guard: "orbit7_guard", vault: "orbit7_index", navfeed: "orbit7_navfeed" };
const blendFile = new URL("../deployments/blend-testnet.json", import.meta.url);
const blend = existsSync(blendFile) ? JSON.parse(readFileSync(blendFile, "utf8")) : null;
if (blend) d.contracts = { ...d.contracts, navfeed: blend.navfeed };
const server = new rpc.Server(d.rpcUrl);
let codeBad = 0;
console.log("code");
for (const [name, id] of Object.entries(d.contracts).filter(([n]) => WASM[n])) {
  const onChain = sha(await server.getContractWasmByContractId(id));
  const file = new URL(`../target/wasm32v1-none/release/${WASM[name]}.wasm`, import.meta.url);
  const local = existsSync(file) ? sha(readFileSync(file)) : null;
  if (local && local !== onChain) codeBad++;
  const tag = local === null ? "    " : local === onChain ? "ok  " : "BAD ";
  console.log(`  ${tag}${name.padEnd(11)} ${id}  wasm ${onChain.slice(0, 16)}…${local === null ? "  (no local build to compare)" : local === onChain ? "  = local build" : `  local build is ${local.slice(0, 16)}…`}`);
}
const STATE = ["open", "weekend", "holiday", "early close", "outside 2026-2035"];
const BLOCKED = { 4: "the market is closed", 5: "a price is stale", 9: "the two sources disagree" };
let bad = 0;

for (const [key, relayId] of [["index", d.contracts.indexRelay], ["check", d.contracts.checkRelay]]) {
  const src = SOURCES[key];
  const evm = clientFor(src);
  await checkFeeds(evm, src.feeds);
  const relay = await client(d, relayId);
  const label = (await relay.source()).result;
  const quotes = (await relay.quotes({ assets: SYMBOLS })).result;
  const rounds = await evm.multicall({
    contracts: src.feeds.map((f, i) => ({ address: f.feed, abi: AGG_ABI, functionName: "getRoundData", args: [BigInt(quotes[i].round)] })),
    allowFailure: false,
  });
  console.log(`\n${key} relay ${relayId}\n  "${label}"`);
  src.feeds.forEach((f, i) => {
    const q = quotes[i];
    const [, answer, , updatedAt] = rounds[i];
    const ok = BigInt(q.price) === answer && BigInt(q.source_time) === updatedAt;
    if (!ok) bad++;
    const age = Math.round(Date.now() / 1000 - Number(q.checked_at));
    console.log(
      `  ${ok ? "ok  " : "BAD "}${f.symbol.padEnd(6)}${(Number(q.price) / 1e8).toFixed(2).padStart(9)}  round ${q.round}` +
        `  source ${new Date(Number(q.source_time) * 1000).toISOString().slice(0, 16)}Z  confirmed ${age}s ago` +
        (ok ? "" : `  chain says ${(Number(answer) / 1e8).toFixed(2)} @ ${updatedAt}`),
    );
  });
}

const guard = await client(d, d.contracts.guard);
const g = (await guard.config()).result;
console.log(`\nguard ${d.contracts.guard}`);
console.log(`  limits: gap ${(g.max_gap_bps / 100).toFixed(2)}%, confirmed within ${g.max_age}s, check round within ${Number(g.check_max_age) / 3600}h`);
const vault = await client(d, d.contracts.vault);
const n = (await vault.nav_info()).result;
console.log(`\nvault ${d.contracts.vault}`);
console.log(`  NAV $${(Number(n.nav) / 1e8).toFixed(4)}   market ${STATE[n.state] ?? n.state}   largest gap ${(n.max_gap_bps / 100).toFixed(2)}%`);
console.log(`  ${n.tradable ? "orders fill now" : `orders wait: ${n.live ? "the vault is paused" : BLOCKED[n.blocked_by] ?? n.blocked_by}`}`);
if (blend) {
  const feed = await client(d, blend.navfeed);
  const p = (await feed.lastprice({ asset: { tag: "Stellar", values: [d.contracts.vault] } })).result;
  const pool = await client(d, blend.pool);
  const cfg = (await pool.get_config()).result;
  const usdc = (await pool.get_reserve({ asset: blend.blend.USDC })).result;
  const lent = (Number(usdc.data.d_supply) * Number(usdc.data.d_rate)) / 1e12 / 1e7;
  console.log(`\nBlend pool ${blend.pool} (Blend's factory and backstop)`);
  console.log(`  status ${cfg.status === 0 ? "active" : cfg.status}   oracle NavFeed ${blend.navfeed}`);
  console.log(`  sMAG7 price for Blend: ${p ? `$${(Number(p.price) / 1e8).toFixed(4)} (= the vault's NAV while the guard accepts it)` : "none: the guard refuses, so Blend lends nothing against sMAG7"}`);
  console.log(`  USDC lent out now: $${lent.toFixed(2)}`);
}
console.log(bad ? `\n${bad} price(s) do not match their source round` : "\nevery stored price matches its Chainlink round");
if (codeBad) console.log(`${codeBad} contract(s) differ from the local build (build with \`npm run build:deployed\` and Stellar CLI 30.0.1)`);
process.exit(bad || codeBad ? 1 : 0);
