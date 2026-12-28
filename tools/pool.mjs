// BinPool on testnet: the sMAG7/USDC pool. Deploys it, lays out its first liquidity, and reads it.
//
//   node pool.mjs              read: the pool's price, the feed's, and the bins round the active one
//   node pool.mjs --deploy     build and deploy the pool at the feed's price now, as the CLI identity
//                              `orbit7-admin` (the pool has no admin: the deployer has no power over it)
//   node pool.mjs --deploy --replace "why"   deploy this checkout's build in place of the pool on
//                              record, which moves under `previous` with the reason
//   node pool.mjs --retire     the accounts that seeded a previous pool take all of it out again
//   node pool.mjs --seed [n]   n new testnet accounts (default 1), each funded by Friendbot, buy USDC
//                              and sMAG7 and provide them round the price
//   node pool.mjs --level      when one side has run out (the tests' buys take sMAG7 and leave dollars),
//                              an account of ours buys sMAG7 at the index price and sells it to the pool
//                              until its price is the feed's again
//   node pool.mjs --trade      a new testnet account buys $50 of sMAG7 from the pool and sells it back
//
// The liquidity --seed puts in is ours, put there by this script: deployments/pool-testnet.json lists
// every account that did, and nothing in the app or the docs may call it anybody else's. The seed
// accounts' keys stay in tools/.pool/ (not in git), so that the liquidity can be moved or taken out.
import { Asset, Keypair } from "@stellar/stellar-sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const FILE = join(root, "deployments/pool-testnet.json");
const KEYS = join(here, ".pool");
const D = 10_000_000n; // 7 decimals
const SCALE = 10n ** 18n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (x) => `$${(Number(x) / 1e7).toFixed(2)}`;

/** What the pool is made with. The price of bin 0 is $100: the index started there. */
export const CONFIG = { bin_step_bps: 10, base_price: 100n * D, fee_bps: 10, closed_fee_bps: 30, band_bps: 200, capture_bps: 8000 };
/** The bin whose price is the last at or under `price` (a number of dollars). */
export const binOf = (price, cfg = CONFIG) => Math.floor(Math.log(price / (Number(cfg.base_price) / 1e7)) / Math.log(1 + cfg.bin_step_bps / 1e4));
/** A curve of weights for `n` bins away from the active one: most next to it, least at the far end. */
export const curve = (n) => Array.from({ length: n }, (_, k) => n - k);
/** `total` split by `weights`, in whole units, the remainder to the first. */
export function split(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => (total * BigInt(w)) / BigInt(sum));
  parts[0] += total - parts.reduce((a, b) => a + b, 0n);
  return parts;
}

const record = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");

async function feedPrice(d, feed, token) {
  const f = await client(d, feed);
  const p = (await f.lastprice({ asset: { tag: "Stellar", values: [token] } })).result;
  return p ? Number(p.price) / 1e8 : null;
}

async function read() {
  const r = record();
  if (!r) return console.log("no pool yet: node pool.mjs --deploy");
  const d = deployment();
  const pool = await client(d, r.pool);
  const info = (await pool.info()).result;
  const price = (x) => (Number(x) / Number(SCALE)).toFixed(4);
  console.log(`pool ${r.pool}`);
  console.log(`  active bin ${info.active} at $${price(info.price)} · feed ${info.feed_price > 0n ? "$" + price(info.feed_price) : "has no price"}`);
  console.log(`  holds ${(Number(info.x) / 1e7).toFixed(4)} sMAG7 and ${usd(info.y)}`);
  const bins = (await pool.bins({ from: info.active - 12, to: info.active + 12 })).result;
  for (const b of bins.slice().reverse()) {
    if (b.shares === 0n) continue;
    console.log(`  ${String(b.id).padStart(5)}  $${price(b.price)}  ${(Number(b.x) / 1e7).toFixed(4).padStart(10)} sMAG7  ${usd(b.y).padStart(10)}${b.id === info.active ? "  <- active" : ""}`);
  }
}

async function deploy() {
  const before = record();
  const a = process.argv;
  const why = a.includes("--replace") ? a[a.indexOf("--replace") + 1] : null;
  if (before && !why) throw new Error(`${FILE} already names a pool: --replace "why" deploys another in its place`);
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: root, encoding: "utf8" }).trim();
  if (dirty) throw new Error("commit the contracts first: the file records the commit the binary was built from");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const d = deployment();
  const blend = JSON.parse(readFileSync(join(root, "deployments/blend-testnet.json"), "utf8"));
  const token_x = d.contracts.vault;
  const token_y = new Asset(d.usdc.code, d.usdc.issuer).contractId(d.passphrase);
  const feed = blend.navfeed;
  // The price to start at: the feed's, or the vault's own NAV while the feed has none.
  const vault = await client(d, token_x);
  const price = (await feedPrice(d, feed, token_x)) ?? Number((await vault.nav_info()).result.nav) / 1e8;
  const active = binOf(price);
  // The clock is the one the feed's guard keeps its hours by.
  const cfg = { token_x, token_y, feed, clock: d.contracts.clock, ...CONFIG, base_price: String(CONFIG.base_price) };
  const stellar = (args) => execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  stellar(["contract", "build", "--locked", "--optimize=false", "--package", "orbit7-pool"]);
  const wasm = "target/wasm32v1-none/release/orbit7_pool.wasm";
  const pool = stellar(["contract", "deploy", "--wasm", wasm, "--source", "orbit7-admin", "--network", "testnet", "--", "--cfg", JSON.stringify(cfg), "--active", String(active)]);
  const wasmHash = execFileSync("sha256sum", [join(root, wasm)], { encoding: "utf8" }).split(" ")[0];
  const previous = before ? [...(before.previous ?? []), { ...before, previous: undefined, replaced: why, replacedAt: new Date().toISOString() }] : [];
  save({ network: "testnet", pool, commit, wasmHash, deployedAt: new Date().toISOString(), startedAt: { price, active }, config: cfg, seeds: [], ...(previous.length ? { previous } : {}) });
  console.log(`pool ${pool}\n  started in bin ${active} ($${price.toFixed(2)})\n  ${FILE}`);
}

/** Every account that seeded a previous pool takes all it has there out again. */
async function retire() {
  const r = record();
  const d = deployment();
  for (const old of r?.previous ?? []) {
    old.retired ??= [];
    for (const s of old.seeds ?? []) {
      if (old.retired.some((x) => x.account === s.account)) continue;
      const secret = JSON.parse(readFileSync(join(KEYS, `${s.account}.json`), "utf8")).secret;
      const pool = await client(d, old.pool, secret);
      const held = (await pool.position({ user: s.account })).result;
      const out = [];
      // A call names sixty bins at most.
      for (let i = 0; i < held.length; i += 60) {
        const takes = held.slice(i, i + 60).map((h) => ({ id: h.id, shares: h.shares }));
        out.push(await send(await pool.remove({ user: s.account, takes })));
      }
      old.retired.push({ account: s.account, bins: held.length, removed: out, at: new Date().toISOString() });
      save(r);
      console.log(`${s.account} took ${held.length} bins out of ${old.pool}${out.length ? "  " + explorer(out[0]) : ""}`);
    }
    const info = (await (await client(d, old.pool)).info()).result;
    console.log(`${old.pool} now holds ${(Number(info.x) / 1e7).toFixed(4)} sMAG7 and ${usd(info.y)} (others', if any)`);
  }
}

/** Buy `dollars` of sMAG7 from the vault and wait for the fill. Returns the tokens held after. */
async function buyIndex(d, kp, dollars) {
  const me = kp.publicKey();
  const vault = await client(d, d.contracts.vault, kp.secret());
  const placed = await send(await vault.place_buy({ user: me, usd_in: dollars }));
  for (let i = 0; i < 45; i++) {
    await sleep(4000);
    if ((await vault.order_ready({ user: me })).result) {
      const s = await vault.settle({ max: 10 });
      if (s.result > 0) await send(s).catch(() => {}); // the relayer may have been first
    }
    if (!(await vault.order({ user: me })).result) return { placed, held: (await vault.balance({ id: me })).result };
  }
  await send(await vault.cancel({ user: me })).catch(() => {});
  throw new Error("the vault did not fill the buy in three minutes (is the market open and the guard giving prices?)");
}

async function seed(n) {
  const r = record();
  if (!r) throw new Error("no pool yet: node pool.mjs --deploy");
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  for (let k = 0; k < n; k++) {
    const kp = Keypair.random();
    const me = kp.publicKey();
    writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
    console.log(`\nseed account ${me}`);
    await friendbot(me);
    console.log(`  USDC  ${explorer(await buyUsdc(d, kp, 950))}`);
    const { placed, held } = await buyIndex(d, kp, 450n * D);
    console.log(`  sMAG7 ${explorer(placed)} -> ${(Number(held) / 1e7).toFixed(4)}`);
    const pool = await client(d, r.pool, kp.secret());
    const dollars = (await (await client(d, r.config.token_y)).balance({ id: me })).result;
    // Twenty bins each side of the active one, most next to it. The active bin itself is left to
    // trading: a bin that holds both tokens takes more only in its own mix.
    const act = (await pool.info()).result.active;
    const w = curve(20);
    const xs = split(held, w), ys = split(dollars - 5n * D, w);
    const offers = [...xs.map((x, i) => ({ id: act + 1 + i, x, y: 0n })), ...ys.map((y, i) => ({ id: act - 1 - i, x: 0n, y }))];
    const added = await send(await pool.add({ user: me, offers }));
    console.log(`  add   ${explorer(added)}`);
    r.seeds.push({ account: me, at: new Date().toISOString(), smag7: String(held), usdc: String(dollars - 5n * D), boughtIndex: placed, added });
    save(r);
  }
  await read();
}

/** One trade each way by a new account: what a trader gets, and what stays in the bins. */
async function trade() {
  const r = record();
  if (!r) throw new Error("no pool yet: node pool.mjs --deploy");
  const d = deployment();
  const kp = Keypair.random();
  const me = kp.publicKey();
  console.log(`account ${me}`);
  await friendbot(me);
  await buyUsdc(d, kp, 200);
  const pool = await client(d, r.pool, kp.secret());
  const amount = 50n * D;
  const q = (await pool.quote({ buy: true, amount_in: amount })).result;
  console.log(`  quote: ${usd(amount)} buys ${(Number(q.out) / 1e7).toFixed(4)} sMAG7, fee ${usd(q.fee)}, ${q.anchored ? "the feed has a price" : "the feed has no price"}`);
  const bought = await send(await pool.swap({ user: me, buy: true, amount_in: amount, min_out: (q.out * 99n) / 100n }));
  console.log(`  buy   ${explorer(bought)}`);
  const held = (await (await client(d, r.config.token_x)).balance({ id: me })).result;
  const s = (await pool.quote({ buy: false, amount_in: held })).result;
  const sold = await send(await pool.swap({ user: me, buy: false, amount_in: held, min_out: (s.out * 99n) / 100n }));
  console.log(`  sell  ${explorer(sold)} -> ${usd(s.out)}`);
  r.trades = [...(r.trades ?? []), { account: me, at: new Date().toISOString(), paid: String(amount), got: String(q.out), bought, back: String(s.out), sold }];
  save(r);
}

/** Bring the pool's price back to the feed's from above, by selling it sMAG7 bought from the vault. */
async function level() {
  const d = deployment();
  const r = JSON.parse(readFileSync(FILE, "utf8"));
  mkdirSync(KEYS, { recursive: true });
  const pool0 = await client(d, r.pool);
  const at = async () => { const i = (await pool0.info()).result; return { price: Number(i.price) / 1e18, feed: Number(i.feed_price) / 1e18, x: Number(i.x) / 1e7, y: Number(i.y) / 1e7 }; };
  const was = await at();
  console.log(`before  $${was.price.toFixed(2)}, the feed $${was.feed.toFixed(2)}: ${was.x.toFixed(3)} sMAG7 and $${was.y.toFixed(0)}`);
  if (!(was.price > was.feed)) return console.log("its price is not above the feed's: nothing to sell it");
  const kp = Keypair.random();
  const me = kp.publicKey();
  writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(me);
  const dollars = Math.min(950, Math.floor((was.y - was.x * was.feed) / 2));
  await buyUsdc(d, kp, dollars);
  await buyIndex(d, kp, BigInt(dollars) * D);
  const vault = await client(d, d.contracts.vault);
  const pool = await client(d, r.pool, kp.secret());
  // A quarter at a time, while what it pays is no less than the feed says less the fee.
  let left = (await vault.balance({ id: me })).result;
  const part = left / 4n;
  while (left > 0n && part > 0n) {
    const amount = left < 2n * part ? left : part;
    const q = (await pool.quote({ buy: false, amount_in: amount })).result;
    if (Number(q.out) / Number(amount) < (await at()).feed * 0.995) break;
    console.log(`sold    ${(Number(amount) / 1e7).toFixed(3)} sMAG7 for ${usd(q.out)}  ${explorer(await send(await pool.swap({ user: me, buy: false, amount_in: amount, min_out: (q.out * 995n) / 1000n })))}`);
    left -= amount;
  }
  const now = await at();
  console.log(`after   $${now.price.toFixed(2)}: ${now.x.toFixed(3)} sMAG7 and $${now.y.toFixed(0)}`);
}

async function main() {
  const a = process.argv.slice(2);
  if (a.includes("--deploy")) return deploy();
  if (a.includes("--retire")) return retire();
  if (a.includes("--trade")) return trade();
  if (a.includes("--level")) return level();
  if (a.includes("--seed")) return seed(Number(a[a.indexOf("--seed") + 1]) || 1);
  return read();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
