// Checks the deployment without trusting us. Needs no key.
//  1. Code: each contract's wasm on testnet has the same SHA-256 as this repo's build (when target/
//     has one; otherwise it prints the on-chain hashes). The market contracts are deployed
//     unoptimized: run `npm run build:deployed` first (Stellar CLI 30.0.1), which reproduces every
//     deployed binary and leaves the market ones in target/.
//  2. Prices: for every price stored in the Chainlink relays, it reads the same round on Base or
//     Arbitrum and confirms the price and time are identical; for the Binance relay, it reads the
//     one-minute candles up to that round from Binance's public klines and recomputes the post by the
//     rule the relay's source() states (the median of the last five traded closes, or the newest one).
//  3. Guard: what the price guard sees right now, including USDC on Reflector's oracle. (USDC is
//     Circle's contract, not ours: not compared.)
//  4. Names: every name in deployments/registry-testnet.json resolves in Stellar Registry to its
//     contract, and every published wasm hash equals that contract's on-chain code. A record marked
//     `live: false` (the 18 Dec names, whose author key is lost) is checked against the ids it
//     stores, not against deployments/testnet.json or the local build.
//
//   node verify.mjs
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { rpc } from "@stellar/stellar-sdk";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { AGG_ABI, checkFeeds, clientFor } from "./chainlink.mjs";
import { binanceMode, expectedAt, pair } from "./binance.mjs";
import { client, deployment } from "./stellar.mjs";

const d = deployment();
const sha = (b) => createHash("sha256").update(b).digest("hex");
const WASM = { clock: "orbit7_clock", indexRelay: "orbit7_oracle", backupRelay: "orbit7_oracle", checkRelay: "orbit7_oracle", guard: "orbit7_guard", vault: "orbit7_index", navfeed: "orbit7_navfeed" };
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
const BLOCKED = { 4: "the market is closed", 5: "fewer than two sources are live", 9: "no two sources agree", 19: "USDC is off its peg", 20: "a relay changed hands", 90: "the NAV at these prices is too large to compute" };

// Stellar Registry: names resolve to their contracts, published hashes to those contracts' code.
const regFile = new URL("../deployments/registry-testnet.json", import.meta.url);
if (existsSync(regFile)) {
  const reg = JSON.parse(readFileSync(regFile, "utf8"));
  const live = reg.live !== false;
  const registry = await client(d, reg.registry);
  console.log(`
Stellar Registry ${reg.registry}${live ? "" : "\n  " + reg.status}`);
  const wasmHash = {};
  for (const [name, w] of Object.entries(reg.wasms)) {
    const h = Buffer.from((await registry.fetch_hash({ wasm_name: name.replace(/^unverified\//, ""), version: w.version })).result.unwrap()).toString("hex");
    wasmHash[name] = h;
    const file = new URL(`../target/wasm32v1-none/release/${w.local}.wasm`, import.meta.url);
    const local = live && existsSync(file) ? sha(readFileSync(file)) : null;
    const ok = h === w.hash && (local === null || local === h);
    if (!ok) codeBad++;
    console.log(`  ${ok ? "ok  " : "BAD "}wasm ${name}@${w.version}  ${h.slice(0, 16)}…${local === null ? "" : local === h ? "  = local build" : "  local build differs"}`);
  }
  for (const [name, c] of Object.entries(reg.contracts)) {
    const id = (await registry.fetch_contract_id({ contract_name: name.replace(/^unverified\//, "") })).result.unwrap();
    const want = c.id ?? d.contracts[c.deployment];
    const code = sha(await server.getContractWasmByContractId(id));
    const ok = id === want && code === wasmHash[c.wasm];
    if (!ok) codeBad++;
    console.log(`  ${ok ? "ok  " : "BAD "}${name.padEnd(30)} ${id}${id === want ? "" : `  record says ${want}`}${code === wasmHash[c.wasm] ? `  runs ${c.wasm}` : "  runs other code"}`);
  }
}
let bad = 0;
const line = (ok, symbol, q, extra = "") =>
  `  ${ok ? "ok  " : "BAD "}${symbol.padEnd(6)}${(Number(q.price) / 1e8).toFixed(2).padStart(9)}  round ${q.round}` +
  `  source ${new Date(Number(q.source_time) * 1000).toISOString().slice(0, 16)}Z  confirmed ${Math.round(Date.now() / 1000 - Number(q.checked_at))}s ago${extra}`;

if (d.contracts.backupRelay) {
  const relay = await client(d, d.contracts.backupRelay);
  console.log(`
backup relay ${d.contracts.backupRelay}
  "${(await relay.source()).result}"`);
  const mode = binanceMode((await relay.source()).result);
  const quotes = (await relay.quotes({ assets: SYMBOLS })).result;
  for (let i = 0; i < SYMBOLS.length; i++) {
    const q = quotes[i];
    const want = await expectedAt(SYMBOLS[i], q.round, mode);
    const ok = !!want && want.price === BigInt(q.price) && want.sourceTime === BigInt(q.source_time);
    if (!ok) bad++;
    const what = mode === "median" && want ? `  median of ${want.minutes} traded minutes` : "";
    console.log(line(ok, SYMBOLS[i], q, ok ? what : want ? `  ${pair(SYMBOLS[i])} gives ${(Number(want.price) / 1e8).toFixed(2)}` : "  no such traded candle"));
  }
}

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
    console.log(line(ok, f.symbol, q, ok ? "" : `  chain says ${(Number(answer) / 1e8).toFixed(2)} @ ${updatedAt}`));
  });
}

const guard = await client(d, d.contracts.guard);
const g = (await guard.config()).result;
console.log(`\nguard ${d.contracts.guard}`);
console.log(`  rule: two of three sources within ${(g.max_gap_bps / 100).toFixed(2)}%, each confirmed within ${g.max_age}s${g.primary_max_age ? `; Coinbase's round within ${Number(g.primary_max_age) / 3600}h` : ""}; Binance's last trade within ${Number(g.backup_max_age) / 60} min; Arbitrum votes in regular hours, round within ${Number(g.check_max_age) / 3600}h`);
const NAMES = ["Coinbase", "Binance", "Arbitrum", "none"];
const picks = (await guard.sources({ assets: SYMBOLS })).result;
picks.forEach((p, i) => {
  const fresh = [0, 1, 2].filter((s) => p.fresh & (1 << s)).map((s) => NAMES[s]).join("+") || "none";
  console.log(`  ${SYMBOLS[i].padEnd(6)} priced by ${NAMES[p.price]}, agreed by ${NAMES[p.check]}   live: ${fresh}`);
});
if (g.pins?.tag === "Pinned") {
  const pin = g.pins.values[0];
  const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  // One relayer per relay (`primary_relayer`, ...); a guard from before that pins one for all three.
  const want = "relayer" in pin ? [pin.relayer, pin.relayer, pin.relayer] : [pin.primary_relayer, pin.backup_relayer, pin.check_relayer];
  const relays = await Promise.all([g.primary, g.backup, g.check].map((id) => client(d, id)));
  const now = await Promise.all(relays.map(async (r) => [(await r.relayer()).result, (await r.max_move_bps()).result]));
  let changed = 0;
  console.log(`  pinned: move limit ${pin.max_move_bps / 100}%, ${new Set(want).size === 3 ? "three different relayer keys" : "ONE relayer key for all three relays"}`);
  now.forEach(([who, mv], i) => {
    const ok = who === want[i] && mv === pin.max_move_bps;
    if (!ok) changed++;
    console.log(`    ${ok ? "ok  " : "BAD "}${NAMES[i].padEnd(9)} relayer ${short(who)}${who === want[i] ? "" : ` (pinned ${short(want[i])})`}, move limit ${mv / 100}%${ok ? "" : ": CHANGED, this relay lost its vote"}`);
  });
  if (!changed) console.log("    all three relays still match their pins");
}
if (g.dollar?.tag === "Checked") {
  const rule = g.dollar.values[0];
  const q = (await guard.dollar()).result;
  console.log(`  dollar: ${rule.asset} on ${rule.oracle} (Reflector) $${(Number(q.price) / 1e8).toFixed(4)}, ${(q.depeg_bps / 100).toFixed(2)}% from $1 (limit ${rule.max_depeg_bps / 100}%), ${Math.round(Date.now() / 1000 - Number(q.time))}s old (limit ${rule.max_age}s)`);
}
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
  console.log(`  sMAG7 price for Blend: ${p ? `$${(Number(p.price) / 1e8).toFixed(4)} (what the vault pays for one sMAG7: NAV less its 0.30% fee, while the guard accepts it)` : "none: the guard refuses, so Blend lends nothing against sMAG7"}`);
  console.log(`  USDC lent out now: $${lent.toFixed(2)}`);
}
console.log(bad ? `\n${bad} price(s) do not match their source` : "\nevery stored price matches its source round or candle");
if (codeBad) console.log(`${codeBad} contract(s) differ from the local build (build with \`npm run build:deployed\` and Stellar CLI 30.0.1)`);
process.exit(bad || codeBad ? 1 : 0);
