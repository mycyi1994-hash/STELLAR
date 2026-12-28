// More than sMAG7: a vault for each basket and each single stock, the feed that prices each for a
// lender, and one router address over those feeds. Testnet.
//
//   node products.mjs             read: every product's price and pool
//   node products.mjs --deploy    build, then deploy what deployments/products-testnet.json does not
//                                 have yet (resumes): a vault and a NavFeed per product, as the CLI
//                                 identity `orbit7-admin`, and the router. Needs the guard to have
//                                 prices: a vault starts at them.
//   node products.mjs --seed      for each product whose pool is empty, a new testnet account buys
//                                 $5,000 of USDC on the DEX and deposits it in that vault's pool
//
// A vault is contracts/index with other stocks and its own token name: the same queued orders at
// the guard's price, and a USDC pool of its own on the other side. A single stock's token starts at
// that stock's price, so one token is worth about one share; a basket starts at $100.
//
// The pools' dollars are ours, deposited by --seed: the file lists every account that did, and
// their keys stay in tools/.products/ (not in git).
import { Keypair } from "@stellar/stellar-sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const FILE = join(root, "deployments/products-testnet.json");
const KEYS = join(here, ".products");
const D = 10_000_000n; // 7 decimals
const SEED_USD = 5000;

/** What we offer beside sMAG7. Baskets are equal-weight, like the index. */
export const PRODUCTS = [
  { symbol: "sCLOUD3", name: "Orbit7 Cloud 3", title: "Cloud 3", components: ["MSFT", "AMZN", "GOOGL"] },
  { symbol: "sAI4", name: "Orbit7 AI 4", title: "AI 4", components: ["NVDA", "MSFT", "GOOGL", "META"] },
  { symbol: "sBIG4", name: "Orbit7 Big 4", title: "Big 4", components: ["AAPL", "MSFT", "NVDA", "GOOGL"] },
  { symbol: "sSHOP3", name: "Orbit7 Consumer 3", title: "Consumer 3", components: ["AAPL", "AMZN", "TSLA"] },
  { symbol: "sADS3", name: "Orbit7 Ads 3", title: "Ads 3", components: ["GOOGL", "META", "AMZN"] },
  { symbol: "sAAPL", name: "Orbit7 Apple", title: "Apple", components: ["AAPL"] },
  { symbol: "sMSFT", name: "Orbit7 Microsoft", title: "Microsoft", components: ["MSFT"] },
  { symbol: "sNVDA", name: "Orbit7 Nvidia", title: "Nvidia", components: ["NVDA"] },
  { symbol: "sAMZN", name: "Orbit7 Amazon", title: "Amazon", components: ["AMZN"] },
  { symbol: "sMETA", name: "Orbit7 Meta", title: "Meta", components: ["META"] },
  { symbol: "sTSLA", name: "Orbit7 Tesla", title: "Tesla", components: ["TSLA"] },
  { symbol: "sGOOGL", name: "Orbit7 Alphabet", title: "Alphabet", components: ["GOOGL"] },
];

const record = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");
const stellar = (args) => execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const NET = ["--source", "orbit7-admin", "--network", "testnet"];

/** The vault's configuration for one product. `launch` is its first price, 8 decimals. */
export function vaultConfig(d, admin, p, launch) {
  return {
    admin,
    usd: d.contracts.usd,
    guard: d.contracts.guard,
    components: p.components,
    launch_nav: String(launch),
    fee_bps: 30,
    fill_delay: 20,
    max_trade: "10000000000",
    cap_bps: 8000,
    rebalance_interval: 2592000,
    name: p.name,
    symbol: p.symbol,
  };
}

async function deploy() {
  const d = deployment();
  const blend = JSON.parse(readFileSync(join(root, "deployments/blend-testnet.json"), "utf8"));
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const r = record() ?? { network: "testnet", commit, guard: d.contracts.guard, wasm: {}, products: [] };
  const admin = stellar(["keys", "address", "orbit7-admin"]);
  // The binaries are uploaded once: a product added later runs the ones on record, built from the commit on record.
  for (const name of ["index", "navfeed", "router"]) {
    if (r.wasm[name]) continue;
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: root, encoding: "utf8" }).trim();
    if (dirty || r.commit !== commit) throw new Error(`the file records binaries built from ${r.commit.slice(0, 7)}: check that commit out, with nothing changed in contracts/`);
    stellar(["contract", "build", "--locked", "--optimize=false", "--package", `orbit7-${name}`]);
    r.wasm[name] ??= stellar(["contract", "upload", "--wasm", `target/wasm32v1-none/release/orbit7_${name}.wasm`, ...NET]);
  }
  save(r);

  const guard = await client(d, d.contracts.guard);
  for (const p of PRODUCTS) {
    let e = r.products.find((x) => x.symbol === p.symbol);
    if (!e) {
      // A single stock's token starts at the stock's price (to the cent); a basket at $100.
      let launch = 100n * 100_000_000n;
      if (p.components.length === 1) {
        const v = (await guard.verdict({ assets: p.components })).result;
        if (Number(v.reason) !== 0) throw new Error(`the guard has no price for ${p.components[0]} now (reason ${v.reason}): run this while it has`);
        launch = (BigInt(v.prices[0]) / 1_000_000n) * 1_000_000n;
      }
      const cfg = vaultConfig(d, admin, p, launch);
      const vault = stellar(["contract", "deploy", "--wasm-hash", r.wasm.index, ...NET, "--", "--cfg", JSON.stringify(cfg)]);
      e = { symbol: p.symbol, name: p.name, title: p.title, components: p.components, launch_nav: String(launch), vault };
      // The router's list is fixed when it is made: a product offered after it is not lent against.
      if (r.router) e.unrouted = true;
      r.products.push(e);
      save(r);
    }
    if (!e.started) {
      stellar(["contract", "invoke", "--id", e.vault, ...NET, "--", "start"]);
      e.started = new Date().toISOString();
      save(r);
    }
    // The feed a lender asks: the vault's price less its fee, while the guard accepts the prices; and both testnet dollars at $1.
    e.navfeed ??= stellar(["contract", "deploy", "--wasm-hash", r.wasm.navfeed, ...NET, "--",
      "--vault", JSON.stringify(e.vault), "--dollars", JSON.stringify([blend.blend.USDC, d.contracts.usd]), "--guard", d.contracts.guard, "--stocks", "[]"]);
    save(r);
    console.log(`${p.symbol.padEnd(8)} vault ${e.vault}  feed ${e.navfeed}`);
  }
  if (!r.router) {
    // One address for a pool: every product by its own feed, sMAG7 by the feed its Blend pool reads,
    // and the two dollars by the first.
    const routes = [
      ...r.products.map((e) => ({ token: e.vault, feed: e.navfeed })),
      { token: d.contracts.vault, feed: blend.navfeed },
      { token: blend.blend.USDC, feed: r.products[0].navfeed },
      { token: d.contracts.usd, feed: r.products[0].navfeed },
    ];
    r.router = stellar(["contract", "deploy", "--wasm-hash", r.wasm.router, ...NET, "--", "--routes", JSON.stringify(routes)]);
    r.deployedAt = new Date().toISOString();
    save(r);
  }
  console.log(`router   ${r.router}\n${FILE}`);
}

async function seed() {
  const r = record();
  if (!r) throw new Error("nothing deployed yet: node products.mjs --deploy");
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  for (const e of r.products) {
    const vault = await client(d, e.vault);
    if ((await vault.pool()).result.lp_supply > 0n) continue;
    const kp = Keypair.random();
    const me = kp.publicKey();
    writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
    await friendbot(me);
    await buyUsdc(d, kp, SEED_USD);
    const mine = await client(d, e.vault, kp.secret());
    const hash = await send(await mine.lp_deposit({ user: me, usd_in: BigInt(SEED_USD) * D }));
    e.seed = { account: me, usdc: String(BigInt(SEED_USD) * D), deposit: hash, at: new Date().toISOString() };
    save(r);
    console.log(`${e.symbol.padEnd(8)} $${SEED_USD} from ${me}  ${explorer(hash)}`);
  }
}

async function read() {
  const r = record();
  if (!r) return console.log("nothing deployed yet: node products.mjs --deploy");
  const d = deployment();
  const router = r.router ? await client(d, r.router) : null;
  for (const e of r.products) {
    const vault = await client(d, e.vault);
    const [nav, pool] = await Promise.all([vault.nav_info(), vault.pool()]);
    const lent = router ? (await router.lastprice({ asset: { tag: "Stellar", values: [e.vault] } })).result : null;
    console.log(
      `${e.symbol.padEnd(8)} $${(Number(nav.result.nav) / 1e8).toFixed(2).padStart(8)}  ${nav.result.live ? "live" : `no price (${nav.result.blocked_by})`.padEnd(4)}` +
      `  pool $${(Number(pool.result.lp_equity) / 1e7).toFixed(0).padStart(6)}  lender's price ${lent ? "$" + (Number(lent.price) / 1e8).toFixed(2) : "none"}`,
    );
  }
}

async function main() {
  const a = process.argv.slice(2);
  if (a.includes("--deploy")) return deploy();
  if (a.includes("--seed")) return seed();
  return read();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
