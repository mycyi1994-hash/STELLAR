// MyBasket on testnet: an account's own mix of the single-stock tokens (contracts/basket).
//
//   node basket.mjs                 read: the deployment and its vaults
//   node basket.mjs --of G...       that account's mix and what it holds of it
//   node basket.mjs --deploy        build, upload and deploy over the seven single-stock vaults of
//                                   deployments/products-testnet.json the demo's thirty
//                                   (demo-testnet.json) and the twelve coins (coins-testnet.json), as the CLI identity `orbit7-admin`
//   node basket.mjs --deploy --replace "why"   the same, in place of the one deployed: that one is
//                                   kept in the file under `previous` with the reason
//   node basket.mjs --demo          a new testnet account sets a mix of stocks and Bitcoin, buys $50 of it in one
//                                   signature, waits for the fills, renames it and sells half
//   node basket.mjs --wide          another buys the widest mix there can be, twelve of the demo's
//                                   stocks, cancels it, buys again and sells all: what each costs
//
// The demo's account is ours: its key stays in tools/.basket/ (not in git), and the file lists
// every transaction it made.
import { Keypair } from "@stellar/stellar-sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buyUsdc, client, deployment, explorer, friendbot, send, serverFor } from "./stellar.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const FILE = join(root, "deployments/basket-testnet.json");
const KEYS = join(here, ".basket");
const D = 10_000_000n; // 7 decimals
const WHOLE = 10_000;

const json = (f) => JSON.parse(readFileSync(join(root, "deployments", f), "utf8"));
const record = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");
const stellar = (args) => execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const NET = ["--source", "orbit7-admin", "--network", "testnet"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The single-stock vaults a mix may name: every product that follows one stock. */
export const singles = (products) => products.products.filter((p) => p.components.length === 1).map((p) => ({ symbol: p.symbol, stock: p.components[0], vault: p.vault }));

/** `usd` over shares in hundredths of a percent, as the contract divides it: each rounded down, the rest to the first. */
export function divide(usd, shares) {
  const out = shares.map((b) => (usd * BigInt(b)) / BigInt(WHOLE));
  out[0] += usd - out.reduce((a, b) => a + b, 0n);
  return out;
}

async function deploy(why) {
  const old = record();
  if (old?.basket && !why) throw new Error(`already deployed: ${old.basket} (to put another in its place: --replace "why")`);
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: root, encoding: "utf8" }).trim();
  if (dirty) throw new Error("commit the contracts first: the file records the commit the binary was built from");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const vaults = [...singles(json("products-testnet.json")), ...singles({ products: json("demo-testnet.json").tokens }).map((v) => ({ ...v, demo: true })), ...singles({ products: json("coins-testnet.json").tokens }).map((v) => ({ ...v, coin: true }))];
  stellar(["contract", "build", "--locked", "--optimize=false", "--package", "orbit7-basket"]);
  const wasm = stellar(["contract", "upload", "--wasm", "target/wasm32v1-none/release/orbit7_basket.wasm", ...NET]);
  const basket = stellar(["contract", "deploy", "--wasm-hash", wasm, ...NET, "--", "--vaults", JSON.stringify(vaults.map((v) => v.vault))]);
  const { previous = [], ...was } = old ?? {};
  save({ network: "testnet", commit, wasm, basket, vaults, deployedAt: new Date().toISOString(), ...(old?.basket ? { previous: [{ ...was, retired: why }, ...previous] } : {}) });
  console.log(`MyBasket ${basket}\n${FILE}`);
}

/** Wait until none of `vaults` holds an order of `me`: the relayer fills them; after `patience` seconds anyone may, so we do. */
async function filled(d, vaults, me, secret, patience = 150) {
  const open = async () => (await Promise.all(vaults.map(async (v) => ((await (await client(d, v.vault)).order({ user: me })).result ? v : null)))).filter(Boolean);
  const t0 = Date.now();
  for (;;) {
    const left = await open();
    if (!left.length) return Math.round((Date.now() - t0) / 1000);
    if (Date.now() - t0 > patience * 1000) {
      for (const v of left) await send(await (await client(d, v.vault, secret)).settle({ max: 10 })).catch(() => {});
      if (Date.now() - t0 > (patience + 240) * 1000) throw new Error(`still open after ${patience + 240} s: ${left.map((v) => v.symbol).join(" ")} (is the market open and the guard passing?)`);
    }
    await sleep(6000);
  }
}

async function demo() {
  const r = record();
  if (!r?.basket) throw new Error("nothing deployed yet: node basket.mjs --deploy");
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  const kp = Keypair.random();
  const me = kp.publicKey();
  writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(me);
  await buyUsdc(d, kp, 60);
  const basket = await client(d, r.basket, kp.secret());
  const pick = (stock) => r.vaults.find((v) => v.stock === stock);
  const mix = [["NVDA", 4000], ["MSFT", 3500], ["BTC", 2500]].map(([stock, bps]) => ({ ...pick(stock), bps }));
  const run = { account: me, at: new Date().toISOString(), mix: mix.map((p) => ({ symbol: p.symbol, bps: p.bps })) };
  const note = (k, v) => { run[k] = v; r.demo = run; save(r); };

  note("set", await send(await basket.set({ owner: me, name: "Chips and Bitcoin", parts: mix.map((p) => ({ vault: p.vault, bps: p.bps })) })));
  console.log(`set     ${explorer(run.set)}`);

  // One signature: an order on each of the three vaults for its share of $50. Two ask the stock
  // guard for their price and one the guard over Stellar's own oracles.
  const usd = 50n * D;
  const buy = await basket.buy({ owner: me, usd });
  const placed = buy.result.map(String);
  const want = divide(usd, mix.map((p) => p.bps)).map(String);
  if (JSON.stringify(placed) !== JSON.stringify(want)) throw new Error(`the contract would place ${placed}, not ${want}`);
  note("buy", { usd: String(usd), amounts: placed, tx: await send(buy) });
  console.log(`buy     $50 as ${placed.map((a, i) => `${mix[i].symbol} $${(Number(a) / 1e7).toFixed(2)}`).join(", ")}  ${explorer(run.buy.tx)}`);
  run.buy.filledAfter = await filled(d, mix, me, kp.secret());
  const held = async () => Promise.all(mix.map(async (p) => String((await (await client(d, p.vault)).balance({ id: me })).result)));
  note("held", await held());
  console.log(`filled  after ${run.buy.filledAfter} s: ${run.held.map((a, i) => `${(Number(a) / 1e7).toFixed(4)} ${mix[i].symbol}`).join(", ")}`);

  note("rename", await send(await basket.rename({ owner: me, name: "My three" })));
  console.log(`rename  ${explorer(run.rename)}`);

  // Half of each, again in one signature, which names each stock's amount.
  const half = run.held.map((a) => BigInt(a) / 2n);
  const sell = await basket.sell({ owner: me, amounts: half });
  if (JSON.stringify(sell.result.map(String)) !== JSON.stringify(half.map(String))) throw new Error(`the contract would sell ${sell.result}, not ${half}`);
  note("sell", { shares: sell.result.map(String), tx: await send(sell) });
  console.log(`sell    half: ${run.sell.shares.map((a, i) => `${(Number(a) / 1e7).toFixed(4)} ${mix[i].symbol}`).join(", ")}  ${explorer(run.sell.tx)}`);
  run.sell.filledAfter = await filled(d, mix, me, kp.secret());
  note("left", await held());
  const saved = (await basket.mix({ owner: me })).result;
  note("name", saved.name);
  console.log(`filled  after ${run.sell.filledAfter} s; the mix is "${saved.name}", ${saved.parts.map((p) => p.bps / 100 + "%").join(" / ")}\n${FILE}`);
}

/** What a sent transaction was allowed: its instructions, and how many entries it read and wrote. */
async function cost(hash) {
  const t = await serverFor(deployment().rpcUrl).getTransaction(hash);
  const { instructions, footprint } = JSON.parse(JSON.stringify(t.envelopeXdr, (_, v) => (typeof v === "bigint" ? String(v) : v))).tx.tx.ext.v1.resources;
  return { instructions: Number(instructions), read: footprint.read_only.length, written: footprint.read_write.length };
}

/** The widest mix: twelve stocks. The demo's, so that it runs at any hour. */
async function wide() {
  const r = record();
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  const kp = Keypair.random();
  const me = kp.publicKey();
  writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(me);
  await buyUsdc(d, kp, 130);
  const basket = await client(d, r.basket, kp.secret());
  const mix = r.vaults.filter((v) => v.demo).slice(0, 12);
  const run = { account: me, at: new Date().toISOString(), stocks: mix.map((v) => v.stock) };
  const step = async (name, tx) => {
    const hash = await send(tx);
    run[name] = { tx: hash, ...(await cost(hash)) };
    r.wide = run;
    save(r);
    console.log(`${name.padEnd(8)} ${JSON.stringify(run[name])}`);
  };
  await step("set", await basket.set({ owner: me, name: "Twelve", parts: mix.map((v, i) => ({ vault: v.vault, bps: i < 4 ? 900 : 800 })) }));
  await step("buy", await basket.buy({ owner: me, usd: 60n * D }));
  // Before a price confirmed after the delay is in, an order can be taken back.
  await step("cancel", await basket.cancel({ owner: me })).catch((e) => console.log(`cancel   ${String(e.message ?? e).split("\n")[0].slice(0, 160)}`));
  if ((await Promise.all(mix.map(async (v) => (await (await client(d, v.vault)).order({ user: me })).result))).some(Boolean)) await filled(d, mix, me, kp.secret());
  else await step("again", await basket.buy({ owner: me, usd: 60n * D }));
  run.filledAfter = await filled(d, mix, me, kp.secret());
  const amounts = await Promise.all(mix.map(async (v) => (await (await client(d, v.vault)).balance({ id: me })).result));
  await step("sell", await basket.sell({ owner: me, amounts }));
  run.soldAfter = await filled(d, mix, me, kp.secret());
  save(r);
}

async function read(of) {
  const r = record();
  if (!r?.basket) return console.log("nothing deployed yet: node basket.mjs --deploy");
  const d = deployment();
  const basket = await client(d, r.basket);
  const list = (await basket.vaults()).result;
  console.log(`MyBasket ${r.basket}: ${list.length} vaults (${r.vaults.filter((v) => list.includes(v.vault)).map((v) => v.symbol).join(" ")})`);
  if (!of) return;
  const mix = (await basket.mix({ owner: of })).result;
  if (!mix) return console.log(`${of} has no mix`);
  console.log(`"${mix.name}"`);
  for (const p of mix.parts) {
    const v = r.vaults.find((x) => x.vault === p.vault);
    const vault = await client(d, p.vault);
    const [bal, order] = await Promise.all([vault.balance({ id: of }), vault.order({ user: of })]);
    console.log(`  ${(v?.symbol ?? p.vault).padEnd(7)} ${(p.bps / 100).toFixed(2).padStart(6)}%  holds ${(Number(bal.result) / 1e7).toFixed(4)}${order.result ? `  open ${order.result.buy ? "buy" : "sell"} ${(Number(order.result.amount) / 1e7).toFixed(4)}` : ""}`);
  }
}

async function main() {
  const a = process.argv.slice(2);
  if (a.includes("--deploy")) return deploy(a.includes("--replace") ? a[a.indexOf("--replace") + 1] : null);
  if (a.includes("--demo")) return demo();
  if (a.includes("--wide")) return wide();
  return read(a.includes("--of") ? a[a.indexOf("--of") + 1] : null);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
