// The testnet demo's tokens: thirty more stocks and ten more baskets than the guard can price today.
//
//   node demo-stocks.mjs             read: every demo token's price and pool
//   node demo-stocks.mjs --deploy    deploy what deployments/demo-testnet.json does not have yet
//                                    (resumes): the DemoPrices contract, then a vault for each token,
//                                    with $1,500 of testnet USDC of ours in its pool
//   node demo-stocks.mjs --post      post the prices once, with the key --deploy made
//
// A demo token is the same vault as every other token of ours (contracts/index) over another price:
// not PriceGuard's, which needs Chainlink's signatures and a second source, but contracts/demo, where
// one key copies what Binance's stock tokens last traded at. The witness relayer posts them on every
// tick (relay.mjs). Nothing lends against a demo token and there is no swap pool for one.
//
// The pools' dollars are ours: the file lists every account that deposited, and their keys stay in
// tools/.demo/ (not in git).
import { Keypair, contract } from "@stellar/stellar-sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BINANCE_API, pair, toUnits } from "./binance.mjs";
import { SYMBOLS } from "./feeds.mjs";
import { buyUsdc, client, deployment, friendbot, send, serverFor } from "./stellar.mjs";
import { BID } from "./fee.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const FILE = join(root, "deployments/demo-testnet.json");
const KEYS = join(here, ".demo");
const D = 10_000_000n;
const SEED_USD = 1500;
/** Seconds a price is good for after its post. The witness relayer posts every half minute; a relayer
 *  handing over to the next one can be quiet for some minutes. */
const MAX_AGE = 900;
export const DEMO_SOURCE = "Binance bStocks spot (<SYM>BUSDT), last price, copied by our key";

/** The demo's stocks, by ticker, and the names their tokens carry. */
export const STOCKS = {
  AMD: "AMD", AVGO: "Broadcom", TSM: "TSMC", ASML: "ASML", QCOM: "Qualcomm", INTC: "Intel", MU: "Micron", ARM: "Arm", MRVL: "Marvell", SMCI: "Supermicro",
  NFLX: "Netflix", PLTR: "Palantir", CRWD: "CrowdStrike", ORCL: "Oracle", ADBE: "Adobe", CRM: "Salesforce", IBM: "IBM", RDDT: "Reddit",
  COIN: "Coinbase", HOOD: "Robinhood", MSTR: "Strategy", CRCL: "Circle", PYPL: "PayPal", JPM: "JPMorgan",
  LLY: "Eli Lilly", MRNA: "Moderna", COST: "Costco", BABA: "Alibaba", SPY: "S&P 500", QQQ: "Nasdaq 100",
};
/** The demo's baskets, equal parts, over the demo's stocks and the guard's seven. */
export const BASKETS = [
  ["sTECH10", "Tech 10", ["AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AVGO", "ORCL", "NFLX"]],
  ["sAI8", "AI 8", ["NVDA", "AVGO", "AMD", "TSM", "PLTR", "MSFT", "GOOGL", "ORCL"]],
  ["sCHIPS5", "Chips 5", ["NVDA", "AVGO", "TSM", "AMD", "ASML"]],
  ["sCHIPX5", "Next chips 5", ["INTC", "MU", "QCOM", "ARM", "MRVL"]],
  ["sSOFT5", "Software 5", ["MSFT", "ORCL", "CRM", "ADBE", "IBM"]],
  ["sCRYPTO4", "Crypto 4", ["COIN", "HOOD", "MSTR", "CRCL"]],
  ["sDATA3", "Data 3", ["PLTR", "CRWD", "ORCL"]],
  ["sMEDIA3", "Media 3", ["NFLX", "META", "RDDT"]],
  ["sRETAIL3", "Retail 3", ["AMZN", "COST", "BABA"]],
  ["sHEALTH2", "Health 2", ["LLY", "MRNA"]],
];
export const TOKENS = [
  ...BASKETS.map(([symbol, title, components]) => ({ symbol, title, components })),
  ...Object.entries(STOCKS).map(([s, title]) => ({ symbol: `s${s}`, title, components: [s] })),
];
/** Every stock the DemoPrices contract carries, in its order: a post is one price for each. */
export const ASSETS = [...SYMBOLS, ...Object.keys(STOCKS)];

export const demoRecord = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);

/** Binance's 24-hour figures as a post: a price and a time for each of `assets`, zeros where Binance
 *  gave none. A time later than `nowMs` is brought back to it: the ledger refuses the future. */
export function postOf(assets, tickers, nowMs) {
  const by = new Map(tickers.map((t) => [t.symbol, t]));
  const rows = assets.map((a) => {
    const t = by.get(pair(a));
    const price = t ? toUnits(t.lastPrice) : 0n;
    return price > 0n ? { price, time: BigInt(Math.floor(Math.min(Number(t.closeTime), nowMs - 15_000) / 1000)) } : { price: 0n, time: 0n };
  });
  return { prices: rows.map((r) => r.price), source_times: rows.map((r) => r.time) };
}

export async function readDemoPrices(assets = ASSETS) {
  const q = encodeURIComponent(JSON.stringify(assets.map(pair)));
  const r = await fetch(`${BINANCE_API}/api/v3/ticker/24hr?type=MINI&symbols=${q}`, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`binance ticker HTTP ${r.status}`);
  return postOf(assets, await r.json(), Date.now());
}

/** Post the newest prices as `secret`'s account, one of the contract's posters. */
export async function postDemo(d, secret, record = demoRecord(), feed = null) {
  const own = feed ?? (await client(d, record.prices, secret));
  const { prices, source_times } = await readDemoPrices(record.assets);
  return send(await own.post({ by: Keypair.fromSecret(secret).publicKey(), prices, source_times }));
}

const cli = (args) => execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
/** An account of this tool's own: made and funded the first time it is asked for, kept in KEYS. */
async function account(name) {
  mkdirSync(KEYS, { recursive: true });
  const file = join(KEYS, `${name}.json`);
  if (existsSync(file)) return Keypair.fromSecret(JSON.parse(readFileSync(file, "utf8")).secret);
  const kp = Keypair.random();
  writeFileSync(file, JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(kp.publicKey());
  return kp;
}
const NET = ["--source", "orbit7-admin", "--network", "testnet"];
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");

async function deploy() {
  const d = deployment();
  const products = JSON.parse(readFileSync(join(root, "deployments/products-testnet.json"), "utf8"));
  const poster = await account("poster");
  const [secret, mine] = [poster.secret(), poster.publicKey()];
  const admin = cli(["keys", "address", "orbit7-admin"]);
  let r = demoRecord();
  if (!r) {
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: root, encoding: "utf8" }).trim();
    if (dirty) throw new Error("commit contracts/ first: the file records the commit the binary was built from");
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    cli(["contract", "build", "--locked", "--optimize=false", "--package", "orbit7-demo"]);
    const wasm = cli(["contract", "upload", "--wasm", "target/wasm32v1-none/release/orbit7_demo.wasm", ...NET]);
    // The witness relayer's key, which copies the same market for the guard, and our own.
    const witness = (await (await client(d, d.contracts.witness)).poster()).result;
    const posters = [witness, mine];
    const prices = cli(["contract", "deploy", "--wasm-hash", wasm, ...NET, "--", "--posters", JSON.stringify(posters), "--assets", JSON.stringify(ASSETS),
      "--source", JSON.stringify(DEMO_SOURCE), "--max_age", String(MAX_AGE)]);
    r = { network: "testnet", commit, wasm, index_wasm: products.wasm.index, prices, source: DEMO_SOURCE, max_age: MAX_AGE, posters, assets: ASSETS, tokens: [], deployedAt: new Date().toISOString() };
    save(r);
    console.log(`prices ${prices}`);
  }
  await postDemo(d, secret, r);
  const beat = setInterval(() => postDemo(d, secret, r).catch((e) => console.log("post", String(e.message ?? e).slice(0, 120))), 240_000);
  const { result: v } = await (await client(d, r.prices)).verdict({ assets: r.assets });
  const at = new Map(r.assets.map((a, i) => [a, BigInt(v.prices[i])]));
  let adminTurn = Promise.resolve();
  /** One vault, from an account of its own, which also fills its pool. The admin starts it, in turn. */
  const one = async (p) => {
    let e = r.tokens.find((x) => x.symbol === p.symbol);
    if (e?.seed) return;
    const kp = await account(p.symbol);
    const me = kp.publicKey();
    if (!e) {
      const launch = p.components.length === 1 ? (at.get(p.components[0]) / 1_000_000n) * 1_000_000n : 100n * 100_000_000n;
      const cfg = { admin, usd: d.contracts.usd, guard: r.prices, components: p.components, launch_nav: launch, fee_bps: 30, fill_delay: 20, max_trade: 10_000_000_000n,
        cap_bps: 8000, rebalance_interval: 2_592_000n, name: `Demo ${p.title}`, symbol: p.symbol };
      const tx = await contract.Client.deploy({ cfg }, { wasmHash: r.index_wasm, networkPassphrase: d.passphrase, rpcUrl: d.rpcUrl, server: serverFor(d.rpcUrl), publicKey: me, fee: BID,
        signTransaction: contract.basicNodeSigner(kp, d.passphrase).signTransaction });
      const sent = await tx.signAndSend();
      e = { symbol: p.symbol, title: p.title, components: p.components, launch_nav: String(launch), vault: sent.result.options.contractId };
      r.tokens.push(e);
      save(r);
    }
    if (!e.started) {
      const start = () => cli(["contract", "invoke", "--id", e.vault, ...NET, "--", "start"]);
      await (adminTurn = adminTurn.catch(() => {}).then(start));
      e.started = new Date().toISOString();
      save(r);
    }
    const vault = await client(d, e.vault, kp.secret());
    if ((await vault.pool()).result.lp_supply === 0n) {
      const usd = await client(d, d.contracts.usd);
      const has = await usd.balance({ id: me }).then((x) => x.result).catch(() => 0n);
      if (has < BigInt(SEED_USD) * D) await buyUsdc(d, kp, SEED_USD);
      e.seed = { account: me, usdc: String(BigInt(SEED_USD) * D), deposit: await send(await vault.lp_deposit({ user: me, usd_in: BigInt(SEED_USD) * D })), at: new Date().toISOString() };
      save(r);
    }
    console.log(`${p.symbol.padEnd(9)} ${e.vault}  pool $${SEED_USD}`);
  };
  const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
  const todo = TOKENS.filter((p) => !only || only.includes(p.symbol));
  let bad = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let p; (p = todo.shift()); ) await one(p).catch((e) => { bad++; console.log(`${p.symbol} FAILED ${String(e?.message ?? e).split("\n")[0].slice(0, 200)}`); });
  }));
  clearInterval(beat);
  r.tokens.sort((a, b) => TOKENS.findIndex((t) => t.symbol === a.symbol) - TOKENS.findIndex((t) => t.symbol === b.symbol));
  save(r);
  console.log(bad ? `${bad} failed: run it again` : `${r.tokens.length} tokens`);
}

async function read() {
  const r = demoRecord();
  if (!r) return console.log("nothing deployed yet: node demo-stocks.mjs --deploy");
  const d = deployment();
  for (const e of r.tokens) {
    const vault = await client(d, e.vault);
    const [nav, pool] = await Promise.all([vault.nav_info(), vault.pool()]);
    console.log(`${e.symbol.padEnd(9)} $${(Number(nav.result.nav) / 1e8).toFixed(2).padStart(8)}  ${nav.result.live ? "live" : `no price (${nav.result.blocked_by})`}  pool $${(Number(pool.result.lp_equity) / 1e7).toFixed(0)}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const a = process.argv.slice(2);
  if (a.includes("--deploy")) await deploy();
  else if (a.includes("--post")) console.log(await postDemo(deployment(), (await account("poster")).secret()));
  else await read();
}
