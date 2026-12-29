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
import { BINANCE_NAME, FLOOR_USD, expectedAt, pair, tradedAt } from "./binance.mjs";
import { checkFeeds, clientFor } from "./chainlink.mjs";
import { explainCode, stateText } from "./explain.mjs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { fromNodes, nodesOf } from "./nodes.mjs";
import { ROLES } from "./relay.mjs";
import { shortOf, whyShort } from "./short.mjs";
import { round } from "../sdk/src/reports.mjs";
import { client, deployment, serverFor } from "./stellar.mjs";

const d = deployment();
const server = serverFor(d.rpcUrl);
const read = (f) => (existsSync(f) ? readFileSync(f) : null);
const json = (name) => JSON.parse(read(new URL(`../deployments/${name}`, import.meta.url)) ?? "null");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const usd = (p) => `$${(Number(p) / 1e8).toFixed(2)}`;
let bad = 0;
const line = (ok, text) => {
  if (!ok) bad++;
  console.log(`  ${ok ? "ok " : "BAD"} ${text}`);
};
const same = (a, b) => JSON.stringify(a, (_, v) => (typeof v === "bigint" ? Number(v) : v)) === JSON.stringify(b, (_, v) => (typeof v === "bigint" ? Number(v) : v));

console.log("code");
const blend = json("blend-testnet.json");
const WASM = { primaryFeed: "signed", checkFeed: "signed", vault: "index", replayGuard: "guard", strictGuard: "guard", openClock: "always", openGuard: "guard", openChainlink: "oracle", openRedstone: "oracle", openReflector: "oracle", openNavfeed: "navfeed_3", strictNavfeed: "navfeed_2", shareNavfeed: "navfeed_3", shareRatio: "test_ratio" };
const ORACLES = ["chainlink", "redstone", "reflector"];
const named = (o, names) => Object.fromEntries(names.filter((k) => o?.[k]).map((k) => [`open${k[0].toUpperCase()}${k.slice(1)}`, o[k]]));
const all = { ...d.contracts, ...d.replay, ...named(d.open, ["clock", ...ORACLES, "guard"]), ...(blend ? { navfeed: blend.navfeed, ...named(blend.open, ["navfeed"]), ...(blend.strict?.navfeed ? { strictNavfeed: blend.strict.navfeed } : {}), ...(blend.share?.pool ? { shareNavfeed: blend.share.navfeed, shareRatio: blend.share.ratio } : {}) } : {}) };
for (const [name, id] of Object.entries(all)) {
  if (name === "usd") continue; // Circle's
  const chain = sha(await server.getContractWasmByContractId(id));
  const wasm = WASM[name] ?? (name.endsWith("Stage") ? "stage" : name);
  const local = read(new URL(`../target/wasm32v1-none/release/orbit7_${wasm}.wasm`, import.meta.url));
  if (local) line(sha(local) === chain, `${name.padEnd(12)} ${id}  ${chain.slice(0, 16)}`);
  else if (process.env.CI) line(false, `${name.padEnd(12)} ${id}  orbit7_${wasm}.wasm was not built`);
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
      const right = same(fromNodes(mine.result), nodes);
      // The round number inside a report is the epoch, so find the round by its time.
      let r = await round(source, f.feed);
      while (r.time > Number(quotes[i].source_time)) r = await round(source, f.feed, r.round - 1n);
      const match = r.price === BigInt(quotes[i].price) && r.time === Number(quotes[i].source_time);
      return { right, match, r, announced: next.result ? ", ANOTHER LIST IS ANNOUNCED" : "", n: nodes };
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
const floor = BigInt((await witness.floor()).result);
line(floor === BigInt(FLOOR_USD) * 100_000_000n, `no vote under $${FLOOR_USD} traded in the hour`);
const whole = (units) => `$${Math.round(Number(units) / 1e8).toLocaleString("en-US")}`;
for (const [i, q] of (await witness.quotes({ assets: SYMBOLS })).result.entries()) {
  const said = (await witness.volume({ asset: SYMBOLS[i] })).result;
  const traded = said ? await tradedAt(SYMBOLS[i], said.until) : null;
  const honest = !said || traded === BigInt(said.usd);
  const dollars = !said ? "no post yet" : `${whole(said.usd)} in the hour${honest ? "" : `, but ${pair(SYMBOLS[i])} gives ${whole(traded)}`}`;
  // A stock that never traded over the floor has no price here, and that is the rule working.
  if (!BigInt(q.price)) {
    line(honest && (!said || BigInt(said.usd) < floor), `${SYMBOLS[i].padEnd(6)}${"none".padStart(9)}  ${dollars}, under the floor`);
    continue;
  }
  const want = await expectedAt(SYMBOLS[i], q.round);
  const ok = !!want && want.price === BigInt(q.price) && want.sourceTime === BigInt(q.source_time);
  const now = said && BigInt(said.usd) < floor ? ", under the floor now" : "";
  line(ok && honest, `${SYMBOLS[i].padEnd(6)}${usd(q.price).padStart(9)}  ${ok ? `median of ${want.minutes} traded minutes` : want ? `${pair(SYMBOLS[i])} gives ${usd(want.price)}` : "no such candle"}; ${dollars}${now}`);
}

console.log("\nguard");
const guard = await client(d, d.contracts.guard);
const plain = ({ dollar, ...cfg }) => ({ ...cfg, dollar: Array.isArray(dollar?.values) ? { [dollar.tag]: dollar.values[0] } : (dollar?.tag ?? dollar) });
const sorted = (o) => (o && typeof o === "object" ? Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, sorted(v)])) : o);
const live = plain((await guard.config()).result);
line(same(sorted(live), sorted(d.guard)), "its sources and rules are the ones in deployments/testnet.json");
line(same([...live.watchers].sort(), [d.keys.primary, d.keys.check].sort()), "a split ratio can be announced by the two watchers' keys only");
for (const s of SYMBOLS) {
  const [now, next] = [(await guard.scales({ asset: s })).result, (await guard.next_split({ asset: s })).result];
  if (next || [now.check, now.witness].some((r) => r.n !== r.d)) console.log(`  ${s}: check × ${now.check.n}/${now.check.d}, witness × ${now.witness.n}/${now.witness.d}${next ? `; A SPLIT IS ANNOUNCED from ${new Date(Number(next.from) * 1000).toISOString()}` : ""}`);
}
const again = plain((await (await client(d, d.replay.replayGuard)).config()).result);
const numbers = ({ witness_alone, max_gap_bps, max_spread_bps, max_age, signed_max_age, witness_max_age, max_still }) => ({ witness_alone, max_gap_bps, max_spread_bps, max_age, signed_max_age, witness_max_age, max_still });
line(same(numbers(again), numbers(live)), "the replay's guard has the same rules");
const NAMES = ["Coinbase", "Binance", "Arbitrum", "none"];
const [v, picks] = (await guard.verdict_and_sources({ assets: SYMBOLS })).result;
const short = shortOf(SYMBOLS, picks);
console.log(`  market ${stateText(v.market.state)}; ${v.reason ? `refuses, #${v.reason}: ${explainCode(v.reason)}` : "prices pass"}`);
picks.forEach((p, i) => console.log(`  ${SYMBOLS[i].padEnd(6)}${usd(v.prices[i]).padStart(9)}  price from ${NAMES[p.price]}, ${short.includes(SYMBOLS[i]) ? "no second source that can vote" : `agreed by ${NAMES[p.check]}`}`));
if (v.reason === 5) for (const l of await whyShort(d, SYMBOLS, picks)) console.log(`  ${l}`);
if (d.guard.dollar.Checked) {
  const q = (await guard.dollar()).result;
  console.log(`  USDC $${(Number(q.price) / 1e8).toFixed(4)} on Reflector`);
}

if (d.contracts.strictGuard) {
  const strict = await client(d, d.contracts.strictGuard);
  const cfg = plain((await strict.config()).result);
  line(same(sorted(cfg), sorted({ ...d.guard, witness_alone: false })), `strict guard ${d.contracts.strictGuard}: the same sources and rules, but two signed prices must agree`);
  const r = (await strict.verdict({ assets: SYMBOLS })).result;
  console.log(`  ${r.reason ? `refuses, #${r.reason}: ${explainCode(r.reason)}` : "prices pass"}`);
}

if (d.open) {
  console.log("\nthe guard over the oracles Stellar already has");
  const open = await client(d, d.open.guard);
  line(same(sorted(plain((await open.config()).result)), sorted(d.open.rules)), `${d.open.guard}: its sources and rules are the ones in deployments/testnet.json`);
  for (const k of ORACLES) {
    const source = await client(d, d.open[k]);
    // Each adapter's own limit: what its oracle goes without a new price, and a margin (tools/oracles.mjs).
    const oldest = Number((await source.max_age()).result);
    line((await source.oracle()).result === d.open.oracles[k] && oldest === Number(d.open.ages?.[k] ?? d.open.rules.signed_max_age), `${k.padEnd(10)}${d.open[k]} reads ${d.open.oracles[k]} (${(await source.source()).result}), no price older than ${oldest / 3600} h`);
  }
  const [o, sources] = (await open.verdict_and_sources({ assets: d.open.assets })).result;
  const WHO = ["Chainlink", "Reflector", "RedStone", "none"];
  console.log(`  ${o.reason ? `refuses, #${o.reason}: ${explainCode(o.reason)}` : "prices pass"}`);
  sources.forEach((p, i) => console.log(`  ${d.open.assets[i].padEnd(6)}${`$${(Number(o.prices[i]) / 1e8).toFixed(4)}`.padStart(12)}  ${o.reason ? `shown by ${WHO[p.price]}, agreed by none that can vote` : `price from ${WHO[p.price]}, agreed by ${WHO[p.check]}`}`));
  if (blend?.open?.pool) {
    const cfg = (await (await client(d, blend.open.pool)).get_config()).result;
    line(cfg.oracle === blend.open.navfeed, `Blend pool ${blend.open.pool} lends against XLM at that price`);
  }
}

const vault = await client(d, d.contracts.vault);
const n = (await vault.nav_info()).result;
console.log(`\nvault: ${n.live ? `sMAG7 ${usd(n.nav)}` : `no price now, #${n.blocked_by}`}`);
if (blend) {
  const p = (await (await client(d, blend.navfeed)).lastprice({ asset: { tag: "Stellar", values: [d.contracts.vault] } })).result;
  const cfg = (await (await client(d, blend.pool)).get_config()).result;
  line(cfg.oracle === blend.navfeed, `Blend pool ${blend.pool} reads NavFeed: ${p ? `sMAG7 ${usd(p.price)}` : "no price, so it lends nothing"}`);
}
if (blend?.strict?.pool) {
  // The strict pool: its oracle is the NavFeed over the strict guard, and that NavFeed has a price
  // exactly when the strict guard does, the same one (the test token stands for one share).
  const st = blend.strict;
  const feed = await client(d, st.navfeed);
  const cfg = await (await client(d, st.pool)).get_config();
  const guard = await feed.guard();
  let p, v, same;
  // The two reads can fall on either side of a new price, so a difference is asked about again.
  for (let i = 0; i < 3 && !same; i++) {
    [p, v] = await Promise.all([
      feed.lastprice({ asset: { tag: "Stellar", values: [blend.stock.token] } }),
      (await client(d, d.contracts.strictGuard)).verdict({ assets: [blend.stock.ticker] }),
    ]);
    const want = v.result.reason === 0 ? v.result.prices[0] : null; // both have 8 decimals
    same = want === null ? !p.result : !!p.result && p.result.price === want;
  }
  line(cfg.result.oracle === st.navfeed && guard.result === d.contracts.strictGuard && same, `Blend pool ${st.pool} reads the strict guard: ${blend.stock.ticker} ${p.result ? usd(p.result.price) : `no price now (#${v.result.reason}), so it lends nothing`}`);
}
if (blend?.share?.pool) {
  // The share pool: its token counts in today's shares, which a contract of its own reports. The
  // feed has a price exactly when the guard does and that number is within the feed's limits (in
  // the guard's unit), and then it is the guard's price of a share times the number.
  const sh = blend.share;
  const feed = await client(d, sh.navfeed);
  const [cfg, of, stocks] = await Promise.all([(await client(d, sh.pool)).get_config(), feed.guard(), feed.stocks()]);
  const [listed] = stocks.result;
  const limits = listed?.shares.values?.[0];
  const counted = stocks.result.length === 1 && listed.token === sh.stock.token && listed.unit.tag === "Share" && listed.shares.tag === "Reported" && limits.by === sh.ratio && limits.max * 2n < limits.min * 3n;
  let p, v, per, same;
  for (let i = 0; i < 3 && !same; i++) {
    [p, v, per] = await Promise.all([
      feed.lastprice({ asset: { tag: "Stellar", values: [sh.stock.token] } }),
      guard.verdict({ assets: [sh.stock.ticker] }),
      (await client(d, sh.ratio)).per_token(),
    ]);
    const split = (await guard.scales({ asset: sh.stock.ticker })).result.check;
    const unit = (BigInt(per.result) * BigInt(split.d)) / BigInt(split.n);
    const want = v.result.reason === 0 && unit >= limits.min && unit <= limits.max ? (((BigInt(v.result.prices[0]) * BigInt(split.d)) / BigInt(split.n)) * BigInt(per.result)) / 10_000_000n : null;
    same = want === null ? !p.result : !!p.result && p.result.price === want;
  }
  const shares = Number(per.result) / 1e7;
  line(cfg.result.oracle === sh.navfeed && of.result === d.contracts.guard && counted && same, `Blend pool ${sh.pool} lends against a token counted in shares (${shares} a token, by ${sh.ratio}): ${p.result ? usd(p.result.price) : `no price now (guard #${v.result.reason}), so it lends nothing`}`);
}
if (blend?.strict?.pool && blend.stock?.offer) {
  // What the Build tab's loan needs: test AAPL to buy from the test issuer's offer, and test USDC
  // left to lend in the strict pool. 2 AAPL and 100 USDC a run (web/src/loanRun.ts).
  const { issuer, code, offer } = blend.stock;
  const mine = await fetch(`https://horizon-testnet.stellar.org/accounts/${issuer}/offers?limit=200`).then((r) => (r.ok ? r.json() : null), () => null);
  const left = mine?._embedded.records.find((o) => o.selling.asset_code === code && o.buying.asset_type === "native");
  const usdc = (await (await client(d, blend.strict.pool)).get_reserve({ asset: blend.blend.USDC })).result;
  const R12 = 1_000_000_000_000n;
  const room = ((usdc.data.b_supply * usdc.data.b_rate * BigInt(usdc.config.max_util)) / 10_000_000n - usdc.data.d_supply * usdc.data.d_rate) / R12 / 1_000_000_000n;
  if (!mine) console.log("  ?   the Build tab's loan: Horizon did not answer, so the issuer's offer was not read");
  else line(Number(left?.amount ?? 0) >= 2 && Number(left.price) <= offer.xlmEach && room >= 1n, `the Build tab's loan: ${Number(left?.amount ?? 0)} test ${blend.stock.ticker} on offer at ${left ? Number(left.price) : "?"} XLM each, and test USDC for ${room} loans of 100`);
}
const byHash = json("registry-testnet.json")?.deployedByHash?.id;
if (byHash && blend?.strict?.navfeed) {
  // The NavFeed that docs/contracts.md deploys with one command from the published hash of 3.0.0:
  // that code, over the strict guard, with the strict pool's feed's answer for the same token.
  const local = read(new URL("../target/wasm32v1-none/release/orbit7_navfeed_3.wasm", import.meta.url));
  const code = sha(await server.getContractWasmByContractId(byHash));
  const one = await client(d, byHash);
  const ask = (feed) => feed.lastprice({ asset: { tag: "Stellar", values: [blend.stock.token] } });
  let a, b;
  for (let i = 0; i < 3 && (i === 0 || a.result?.price !== b.result?.price); i++) [a, b] = await Promise.all([ask(one), ask(await client(d, blend.strict.navfeed))]);
  const built = local ? sha(local) === code : !process.env.CI;
  line(built && (await one.guard()).result === d.contracts.strictGuard && a.result?.price === b.result?.price, `NavFeed 3.0.0 deployed by its published hash ${byHash}  ${code.slice(0, 16)}: ${a.result ? usd(a.result.price) : "no price now"}, as the strict pool's feed`);
}
const built = (name) => new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url);
/** The contract runs the binary `name`: compared when it was built here, and required in CI. */
const runs = async (id, name) => {
  const local = read(built(name));
  const code = sha(await server.getContractWasmByContractId(id));
  return { ok: local ? sha(local) === code : !process.env.CI, code };
};
const binpool = json("pool-testnet.json");
if (binpool?.pool) {
  // The sMAG7 / USDC pool: BinPool as its commit builds it, on this vault's token, read against the
  // feed the sMAG7 Blend pool reads, with the guard's own clock to say when no price is the closed
  // market's.
  const pool = await client(d, binpool.pool);
  const [bin, cfg, info] = [await runs(binpool.pool, "orbit7_pool"), (await pool.config()).result, (await pool.info()).result];
  line(bin.ok && cfg.token_x === d.contracts.vault && cfg.token_y === d.contracts.usd && cfg.feed === blend?.navfeed && cfg.clock === d.contracts.clock,
    `BinPool ${binpool.pool}  ${bin.code.slice(0, 16)}: sMAG7 / USDC at $${(Number(info.price) / 1e18).toFixed(2)} in bin ${info.active}, ${(Number(info.x) / 1e7).toFixed(2)} sMAG7 and $${(Number(info.y) / 1e7).toFixed(0)} in it`);
}
const more = json("products-testnet.json");
// The products the router was made with: one offered later has a vault, a feed and a pool, and is not lent against.
const routed = (more?.products ?? []).filter((e) => !e.unrouted);
const pools = json("pools-testnet.json");
if (pools?.pools?.length) {
  // The pools beside it, one a product: the same binary, on that product's token, read against that
  // product's own feed and the same clock.
  const wrong = [];
  let dollars = 0;
  for (const e of pools.pools) {
    const pool = await client(d, e.pool);
    const p = more?.products?.find((x) => x.symbol === e.symbol);
    const [bin, cfg, info] = await Promise.all([runs(e.pool, "orbit7_pool"), pool.config(), pool.info()]);
    if (!bin.ok || !p || cfg.result.token_x !== p.vault || cfg.result.token_y !== d.contracts.usd || cfg.result.feed !== p.navfeed || cfg.result.clock !== d.contracts.clock) wrong.push(e.symbol);
    dollars += (Number(info.result.x) * Number(info.result.price)) / 1e25 + Number(info.result.y) / 1e7;
  }
  line(!wrong.length, `${pools.pools.length} more pools (${pools.pools.map((e) => e.symbol).join(" ")}): each BinPool on that token, against that token's own feed, $${dollars.toFixed(0)} in them${wrong.length ? `; not ${wrong.join(" ")}` : ""}`);
}
if (more?.products?.length) {
  // The vaults beside sMAG7's: each the vault that names its own token, over the same guard, under
  // its own name, and priced for a lender by a NavFeed of its own. Then the router over those feeds.
  const wrong = [];
  for (const e of more.products) {
    const vault = await client(d, e.vault);
    const [v, f, cfg, of] = await Promise.all([runs(e.vault, "orbit7_index_2"), runs(e.navfeed, "orbit7_navfeed_3"), vault.config(), (await client(d, e.navfeed)).vault()]);
    const same = cfg.result.guard === d.contracts.guard && cfg.result.symbol === e.symbol && JSON.stringify(cfg.result.components) === JSON.stringify(e.components) && of.result === e.vault;
    if (!v.ok || !f.ok || !same) wrong.push(e.symbol);
  }
  line(!wrong.length, `${more.products.length} vaults beside sMAG7's (${more.products.map((e) => e.symbol).join(" ")}): each the vault that names its token, over this guard, with a NavFeed of its own${wrong.length ? `; not ${wrong.join(" ")}` : ""}`);
  if (more.router) {
    const router = await client(d, more.router);
    const [bin, routes] = [await runs(more.router, "orbit7_router"), (await router.routes()).result];
    const listed = routed.every((e) => routes.some((r) => r.token === e.vault && r.feed === e.navfeed));
    const first = more.products[0];
    const [x, y] = await Promise.all([router, await client(d, first.navfeed)].map((c) => c.lastprice({ asset: { tag: "Stellar", values: [first.vault] } })));
    line(bin.ok && listed && (x.result?.price ?? null) === (y.result?.price ?? null),
      `FeedRouter ${more.router}  ${bin.code.slice(0, 16)}: ${routes.length} tokens, each asked of its own feed (${first.symbol}: ${x.result ? usd(x.result.price) : "no price now"})`);
  }
  if (blend?.products?.pool) {
    // The Blend pool that lends against them: its oracle is that router, and every product is a reserve.
    const pool = await client(d, blend.products.pool);
    const [cfg, list] = [(await pool.get_config()).result, (await pool.get_reserve_list()).result];
    line(cfg.oracle === more.router && Number(cfg.status) === 0 && routed.every((e) => list.includes(e.vault)) && list.includes(blend.blend.USDC),
      `Blend pool ${blend.products.pool} lends against ${routed.length} of them: its oracle is the router, status ${cfg.status}, ${list.length} reserves`);
  }
}
if (blend?.cash?.pool && more?.products?.length) {
  // The pool that lends the app's own dollar: its oracle is the router, it is on, and its reserves
  // are sMAG7, every other token and that dollar.
  const pool = await client(d, blend.cash.pool);
  const [cfg, list] = [(await pool.get_config()).result, (await pool.get_reserve_list()).result];
  const want = [d.contracts.vault, ...routed.map((e) => e.vault), d.contracts.usd];
  line(cfg.oracle === more.router && Number(cfg.status) === 0 && JSON.stringify(list) === JSON.stringify(want),
    `Blend pool ${blend.cash.pool} lends the app's dollar against sMAG7 and ${routed.length} other tokens: its oracle is the router, status ${cfg.status}, ${list.length} reserves`);
}
const mine = json("basket-testnet.json");
if (mine?.basket && more?.products?.length) {
  // MyBasket: the contract its commit builds, over exactly the vaults that follow one stock each.
  const basket = await client(d, mine.basket);
  const [bin, list] = [await runs(mine.basket, "orbit7_basket_3"), (await basket.vaults()).result];
  const singles = [...more.products, ...(json("demo-testnet.json")?.tokens ?? []), ...(json("coins-testnet.json")?.tokens ?? [])].filter((e) => e.components.length === 1).map((e) => e.vault);
  line(bin.ok && JSON.stringify(list) === JSON.stringify(singles),
    `MyBasket ${mine.basket}  ${bin.code.slice(0, 16)}: an account's own mix over the ${list.length} single-stock vaults, the demo's thirty and the twelve coins among them`);
}
const standing = json("auto-testnet.json");
if (standing?.vaults?.length && more?.products?.length) {
  // AutoBuy: one for sMAG7's vault and one for each basket's, each the contract its commit builds
  // and each buying on the vault it is listed for.
  const ours = [d.contracts.vault, ...more.products.filter((e) => e.components.length > 1).map((e) => e.vault)];
  line(JSON.stringify(standing.vaults.map((v) => v.vault)) === JSON.stringify(ours), `AutoBuy: one for sMAG7 and one for each of the ${ours.length - 1} baskets`);
  for (const v of standing.vaults) {
    const [bin, on] = [await runs(v.auto, "orbit7_auto"), (await (await client(d, v.auto)).vault()).result];
    line(bin.ok && on === v.vault, `AutoBuy ${v.auto}  ${bin.code.slice(0, 16)}: standing orders on ${v.symbol}`);
  }
}
for (const demo of [json("demo-testnet.json"), json("coins-testnet.json")].filter((x) => x?.prices)) {
  // The testnet demo's tokens: the contract their prices are in, and a vault each, the same code as
  // the products', over that contract and never over the guard.
  const own = await client(d, demo.prices);
  const [bin, assets, posters, source] = [await runs(demo.prices, "orbit7_demo"), (await own.assets()).result, (await own.posters()).result, (await own.source()).result];
  line(bin.ok && same(assets, demo.assets) && same(posters, demo.posters) && source === demo.source, `DemoPrices ${demo.prices}  ${bin.code.slice(0, 16)}: ${assets.length} stocks, "${source}"`);
  const wrong = [];
  await Promise.all([0, 1, 2, 3].map(async (k) => {
    for (const e of demo.tokens.filter((_, i) => i % 4 === k)) {
      const [v, cfg] = await Promise.all([runs(e.vault, "orbit7_index_2"), client(d, e.vault).then((c) => c.config())]);
      if (!v.ok || cfg.result.guard !== (e.guard ?? demo.prices) || (e.guard && e.guard !== d.open.guard) || cfg.result.symbol !== e.symbol || !same(cfg.result.components, e.components)) wrong.push(e.symbol);
    }
  }));
  line(!wrong.length, `${demo.tokens.length} tokens: each the same vault over DemoPrices${demo.tokens.some((e) => e.guard) ? ", four of them over the guard on Stellar's own oracles" : ""}${wrong.length ? `; not ${wrong.join(" ")}` : ""}`);
}
console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
process.exit(bad ? 1 : 0);
