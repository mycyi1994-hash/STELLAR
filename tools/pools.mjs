// The pools beside sMAG7 / USDC: one for each basket and each single stock of
// deployments/products-testnet.json, each a BinPool (contracts/pool) running the very binary the
// sMAG7 pool runs, on that product's token and priced by that product's own NavFeed. Testnet.
//
//   node pools.mjs             read: every pool's price and what it holds
//   node pools.mjs --deploy    deploy the ones deployments/pools-testnet.json does not have yet
//                              (resumes), at each vault's price, as the CLI identity `orbit7-admin`
//                              (a pool has no admin: the deployer has no power over it)
//   node pools.mjs --seed      for each pool with no account of ours yet: a new testnet account buys
//                              USDC, lays half of it out under the price and orders the token with the rest
//   node pools.mjs --tokens    each seed account whose order has been filled lays its tokens out over
//                              the price. An order waits for the guard's price, so while the market is
//                              shut this is run again once it has opened
//
// The liquidity is ours, put there by this script: the file lists every account that did, and nothing
// in the app or the docs may call it anybody else's. The accounts' keys stay in tools/.pool/ (not in
// git), so that the liquidity can be moved or taken out.
import { Keypair } from "@stellar/stellar-sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, binOf, curve, split } from "./pool.mjs";
import { buyUsdc, client, deployment, explorer, friendbot, send } from "./stellar.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const FILE = join(root, "deployments/pools-testnet.json");
const KEYS = join(here, ".pool");
const D = 10_000_000n; // 7 decimals
/** Bins each side of the active one that a seed is laid out over. */
const REACH = 20;
const json = (name) => JSON.parse(readFileSync(join(root, "deployments", name), "utf8"));
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");
const record = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
const need = () => {
  const r = record();
  if (!r) throw new Error("no pools yet: node pools.mjs --deploy");
  return r;
};
const secretOf = (account) => JSON.parse(readFileSync(join(KEYS, account + ".json"), "utf8")).secret;
const fail = (e, what) => {
  console.log(`${e.symbol.padEnd(8)} ${what}`);
  process.exitCode = 1;
};

async function deploy() {
  const d = deployment();
  const main = json("pool-testnet.json");
  const r = record() ?? { network: "testnet", commit: main.commit, wasmHash: main.wasmHash, pools: [] };
  for (const p of json("products-testnet.json").products) {
    if (r.pools.some((x) => x.symbol === p.symbol)) continue;
    // Bin 0 is the price the token started at, as the sMAG7 pool's is $100.
    const base = BigInt(p.launch_nav) / 10n;
    const price = Number((await (await client(d, p.vault)).nav_info()).result.nav) / 1e8;
    const active = binOf(price, { ...CONFIG, base_price: base });
    const cfg = { token_x: p.vault, token_y: d.contracts.usd, feed: p.navfeed, clock: d.contracts.clock, ...CONFIG, base_price: String(base) };
    const pool = execFileSync("stellar", ["contract", "deploy", "--wasm-hash", r.wasmHash, "--source", "orbit7-admin", "--network", "testnet", "--", "--cfg", JSON.stringify(cfg), "--active", String(active)],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
    r.pools.push({ symbol: p.symbol, pool, deployedAt: new Date().toISOString(), startedAt: { price, active }, config: cfg, seeds: [] });
    save(r);
    console.log(`${p.symbol.padEnd(8)} ${pool}  bin ${active} ($${price.toFixed(2)})`);
  }
}

/** One pool's first account: its dollars go in now, its tokens when its order is filled. */
async function seedOne(d, r, e) {
  const kp = Keypair.random();
  const me = kp.publicKey();
  writeFileSync(join(KEYS, me + ".json"), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(me);
  await buyUsdc(d, kp, 950);
  const pool = await client(d, e.pool, kp.secret());
  const act = (await pool.info()).result.active;
  const ys = split(495n * D, curve(REACH));
  const added = await send(await pool.add({ user: me, offers: ys.map((y, i) => ({ id: act - 1 - i, x: 0n, y })) }));
  const seeded = { account: me, at: new Date().toISOString(), usdc: String(495n * D), added };
  e.seeds.push(seeded);
  save(r);
  const vault = await client(d, e.config.token_x, kp.secret());
  seeded.ordered = await send(await vault.place_buy({ user: me, usd_in: 450n * D }));
  save(r);
  console.log(`${e.symbol.padEnd(8)} $495 in, $450 ordered  ${explorer(added)}`);
}

async function seed() {
  const r = need();
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  for (const e of r.pools) if (!e.seeds.length) await seedOne(d, r, e).catch((x) => fail(e, "not seeded: " + String(x?.message ?? x).slice(0, 200)));
}

async function tokens() {
  const r = need();
  const d = deployment();
  for (const e of r.pools) {
    for (const s of e.seeds) {
      if (s.tokens) continue;
      const vault = await client(d, e.config.token_x, secretOf(s.account));
      // Anyone may fill an order whose price has arrived; a relayer started before the product was offered does not.
      if ((await vault.order({ user: s.account })).result && (await vault.order_ready({ user: s.account })).result) await send(await vault.settle({ max: 10 })).catch(() => {});
      const held = (await vault.balance({ id: s.account })).result;
      if (held === 0n) { fail(e, "order not filled yet"); continue; }
      const pool = await client(d, e.pool, secretOf(s.account));
      const act = (await pool.info()).result.active;
      const xs = split(held, curve(REACH));
      s.addedTokens = await send(await pool.add({ user: s.account, offers: xs.map((x, i) => ({ id: act + 1 + i, x, y: 0n })) }));
      s.tokens = String(held);
      save(r);
      console.log(`${e.symbol.padEnd(8)} ${(Number(held) / 1e7).toFixed(4)} in  ${explorer(s.addedTokens)}`);
    }
  }
}

async function read() {
  const d = deployment();
  const price = (x) => `$${(Number(x) / 1e18).toFixed(2)}`;
  for (const e of need().pools) {
    const info = (await (await client(d, e.pool)).info()).result;
    console.log(`${e.symbol.padEnd(8)} ${price(info.price).padStart(8)}  feed ${info.feed_price > 0n ? price(info.feed_price) : "none"}  ${(Number(info.x) / 1e7).toFixed(4).padStart(9)} tokens  $${(Number(info.y) / 1e7).toFixed(2)}`);
  }
}

const a = process.argv.slice(2);
await (a.includes("--deploy") ? deploy() : a.includes("--seed") ? seed() : a.includes("--tokens") ? tokens() : read());
