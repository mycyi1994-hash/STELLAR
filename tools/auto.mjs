// AutoBuy on testnet: standing orders to buy one of our baskets, a fixed amount every so often
// (contracts/auto). One AutoBuy a basket.
//
//   node auto.mjs                 read: each basket's AutoBuy, its standing orders and what is due
//   node auto.mjs --deploy        build, upload and deploy one for sMAG7's vault and one for each
//                                 basket's vault, as the CLI identity `orbit7-admin`
//   node auto.mjs --deploy --replace "why"   the same, in place of those deployed: they are kept
//                                 in the file under `previous` with the reason
//   node auto.mjs --add           one for each basket that has none yet, of the binary on record
//   node auto.mjs --run           what anyone may do, and nobody has to sign for: hand out the buys
//                                 that have filled, take back an order that got stuck, and make
//                                 the buys that are due. Uses a new testnet account that Friendbot
//                                 funds, so it needs no key.
//   node auto.mjs --demo          a new testnet account starts a standing order, its first buy is
//                                 made and handed out, and it stops the order
//
// The demo's account is ours: its key stays in tools/.auto/ (not in git), and the file lists every
// transaction it made.
import { Keypair } from "@stellar/stellar-sdk";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buyUsdc, client, deployment, explorer, friendbot, send as submit, serverFor } from "./stellar.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const FILE = join(root, "deployments/auto-testnet.json");
const KEYS = join(here, ".auto");
const D = 10_000_000n; // 7 decimals
/** No buy while holders' claims are over 70% of a vault's pool: the vault itself stops at 80%. */
const BUSY_BPS = 7000;
/** The contract's own limits: buys made together in one order, accounts read in one call, and how
 *  long an order waits on the vault before it can be taken back. */
const MAX_BATCH = 10;
const PAGE = 50;
const STUCK_AFTER = 3600;

const json = (f) => JSON.parse(readFileSync(join(root, "deployments", f), "utf8"));
const record = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");
const stellar = (args) => execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const NET = ["--source", "orbit7-admin", "--network", "testnet"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (v) => `$${(Number(v) / 1e7).toFixed(2)}`;
const first = (e) => String(e?.message ?? e).split("\n")[0];
/** How long an allowance is asked to last, in ledgers: about 173 days, under the 180 the network
 *  keeps an entry and over the 24 weeks a standing order can run. */
const ALLOW_LEDGERS = 3_000_000;

/** Send a prepared call and return its hash, once the network has applied it; a call that failed there throws. */
async function send(tx) {
  const hash = await submit(tx);
  const server = serverFor(deployment().rpcUrl);
  for (let i = 0; i < 30; i++) {
    const got = await server.getTransaction(hash);
    if (got.status === "SUCCESS") return hash;
    if (got.status === "FAILED") throw new Error(`the network applied ${hash} and it failed`);
    await sleep(1000);
  }
  throw new Error(`${hash} was not applied in time`);
}
/** The ledger an allowance set now lasts until. */
const until = async (d) => (await serverFor(d.rpcUrl).getLatestLedger()).sequence + ALLOW_LEDGERS;

/** The vaults that get an AutoBuy: sMAG7's, and every basket's. */
export const baskets = (d, products) => [
  { symbol: "sMAG7", vault: d.contracts.vault },
  ...products.products.filter((p) => p.components.length > 1).map((p) => ({ symbol: p.symbol, vault: p.vault })),
];

async function deploy(why) {
  const old = record();
  if (old && !why) throw new Error(`already deployed (to put others in their place: --replace "why")`);
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: root, encoding: "utf8" }).trim();
  if (dirty) throw new Error("commit the contracts first: the file records the commit the binary was built from");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const d = deployment();
  stellar(["contract", "build", "--locked", "--optimize=false", "--package", "orbit7-auto"]);
  const wasm = stellar(["contract", "upload", "--wasm", "target/wasm32v1-none/release/orbit7_auto.wasm", ...NET]);
  const vaults = [];
  for (const v of baskets(d, json("products-testnet.json"))) {
    const auto = stellar(["contract", "deploy", "--wasm-hash", wasm, ...NET, "--",
      "--usd", d.contracts.usd, "--vault", v.vault, "--busy_bps", String(BUSY_BPS)]);
    vaults.push({ ...v, auto });
    console.log(`AutoBuy ${v.symbol.padEnd(8)} ${auto}`);
  }
  const { previous = [], ...was } = old ?? {};
  save({ network: "testnet", commit, wasm, usd: d.contracts.usd, busy_bps: BUSY_BPS, vaults, deployedAt: new Date().toISOString(), ...(old ? { previous: [{ ...was, retired: why }, ...previous] } : {}) });
  console.log(FILE);
}

/** An AutoBuy for each basket offered since the last deployment, running the binary on record. */
async function add() {
  const r = record();
  if (!r?.vaults?.length) throw new Error("nothing deployed yet: node auto.mjs --deploy");
  const d = deployment();
  for (const v of baskets(d, json("products-testnet.json"))) {
    if (r.vaults.some((x) => x.vault === v.vault)) continue;
    const auto = stellar(["contract", "deploy", "--wasm-hash", r.wasm, ...NET, "--", "--usd", r.usd, "--vault", v.vault, "--busy_bps", String(r.busy_bps)]);
    r.vaults.push({ ...v, auto, addedAt: new Date().toISOString() });
    save(r);
    console.log(`AutoBuy ${v.symbol.padEnd(8)} ${auto}`);
  }
}

/** The accounts whose buy `run` would make now, longest-waiting first: due by time and price, and
 *  with the dollars and the allowance to pay for it. */
async function payable(d, r, v, auto) {
  const count = Number((await auto.count()).result);
  const due = [];
  for (let from = 0; from < count; from += PAGE) due.push(...(await auto.due({ from, n: PAGE })).result);
  const dollars = await client(d, r.usd);
  const rows = await Promise.all(due.map(async (owner) => {
    const [plan, has, may] = await Promise.all([auto.plan({ owner }), dollars.balance({ id: owner }).catch(() => ({ result: 0n })), dollars.allowance({ from: owner, spender: v.auto })]);
    return { owner, plan: plan.result, ok: has.result >= plan.result.usd && may.result >= plan.result.usd };
  }));
  return { due: due.length, owners: rows.filter((x) => x.ok).sort((a, b) => Number(a.plan.next - b.plan.next)).map((x) => x.owner) };
}

/**
 * One pass over every basket, as anyone may make it: hand out what has filled, fill our own order
 * if its price has arrived, take back an order that got stuck, and make the buys that are due.
 * Returns what it did, one line each.
 */
export async function pass(d, r, secret, log = () => {}) {
  const did = [];
  const one = async (v) => {
    const auto = await client(d, v.auto, secret);
    const vault = await client(d, v.vault, secret);
    const batch = (await auto.batch()).result;
    if (batch) {
      if ((await vault.order({ user: v.auto })).result) {
        // The buys' order is still open: when its price has arrived, anyone fills it.
        if ((await vault.order_ready({ user: v.auto })).result) await send(await vault.settle({ max: 10 })).catch((e) => log(`${v.symbol}: fill failed: ${first(e)}`));
      }
      if ((await vault.order({ user: v.auto })).result) {
        // Still there. After an hour it can be taken back, where the vault lets go of it.
        if (Date.now() / 1000 < Number(batch.at) + STUCK_AFTER) return log(`${v.symbol}: the buys' order is waiting for its price`);
        const tx = await auto.cancel().catch((e) => { log(`${v.symbol}: the buys' order is stuck and the vault keeps it: ${first(e)}`); return null; });
        if (!tx) return;
        did.push({ vault: v.symbol, did: "cancel", tx: await send(tx) });
        log(`${v.symbol}: took back an order that waited over an hour; the dollars went back  ${explorer(did.at(-1).tx)}`);
      } else {
        const tx = await auto.settle();
        const shares = tx.result;
        did.push({ vault: v.symbol, did: "settle", shares: String(shares), tx: await send(tx) });
        log(`${v.symbol}: handed out ${(Number(shares) / 1e7).toFixed(4)} ${v.symbol}  ${explorer(did.at(-1).tx)}`);
      }
    }
    const { due, owners } = await payable(d, r, v, auto);
    if (!owners.length) return log(`${v.symbol}: ${due ? `${due} due, none with the dollars to pay` : "nothing due"}`);
    const tx = await auto.run({ owners: owners.slice(0, MAX_BATCH) });
    if (!tx.result) return log(`${v.symbol}: nothing could be bought`);
    did.push({ vault: v.symbol, did: "run", buys: Number(tx.result), tx: await send(tx) });
    log(`${v.symbol}: ${tx.result} buy(s) made together${owners.length > MAX_BATCH ? `, ${owners.length - MAX_BATCH} more next time` : ""}  ${explorer(did.at(-1).tx)}`);
  };
  // One basket's trouble does not hold up the others.
  for (const v of r.vaults) await one(v).catch((e) => log(`${v.symbol}: ${first(e)}`));
  return did;
}

const deployed = () => {
  const r = record();
  if (!r?.vaults?.every((v) => v.auto)) throw new Error("nothing deployed yet: node auto.mjs --deploy");
  return r;
};

async function run() {
  const r = deployed();
  const d = deployment();
  // Anyone may: an account made for this pass, funded by Friendbot.
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  const did = await pass(d, r, kp.secret(), console.log);
  console.log(did.length ? `${did.length} transaction(s) by ${kp.publicKey()}` : "nothing to do");
}

async function demo() {
  const r = deployed();
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  const kp = Keypair.random();
  const me = kp.publicKey();
  writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(me);
  await buyUsdc(d, kp, 40);
  const v = r.vaults.find((x) => x.symbol === "sCLOUD3") ?? r.vaults[0];
  const auto = await client(d, v.auto, kp.secret());
  const run = { account: me, at: new Date().toISOString(), vault: v.symbol, auto: v.auto };
  const note = (k, x) => { run[k] = x; r.demo = run; save(r); };

  // $10 every hour, three times, at any price: one signature, which also sets the allowance.
  note("start", await send(await auto.start({ owner: me, usd: 10n * D, every: 3600n, runs: 3, max_nav: 0n, until: await until(d) })));
  const dollars = await client(d, r.usd);
  note("allowance", String((await dollars.allowance({ from: me, spender: v.auto })).result));
  console.log(`start   $10 of ${v.symbol} every hour, 3 times; allowance ${usd(run.allowance)}  ${explorer(run.start)}`);

  // From here the owner signs nothing: another account makes the pass.
  const keeper = Keypair.random();
  await friendbot(keeper.publicKey());
  run.keeper = keeper.publicKey();
  const did = [];
  const only = { ...r, vaults: [v] };
  for (let i = 0; i < 40 && !did.some((x) => x.did === "settle"); i++) {
    did.push(...(await pass(d, only, keeper.secret(), (s) => console.log("pass    " + s))));
    if (!did.some((x) => x.did === "settle")) await sleep(8000);
  }
  note("passes", did);
  const plan = (await auto.plan({ owner: me })).result;
  const held = (await (await client(d, v.vault)).balance({ id: me })).result;
  note("after", { runs: plan.runs, left: plan.left, spent: String(plan.spent), bought: String(plan.bought), held: String(held), next: Number(plan.next) });
  console.log(`bought  ${(Number(plan.bought) / 1e7).toFixed(4)} ${v.symbol} for ${usd(plan.spent)}; ${plan.left} buys left, the next at ${new Date(Number(plan.next) * 1000).toISOString()}`);

  note("stop", await send(await auto.stop({ owner: me })));
  note("allowanceAfter", String((await dollars.allowance({ from: me, spender: v.auto })).result));
  console.log(`stop    allowance ${usd(run.allowanceAfter)}  ${explorer(run.stop)}\n${FILE}`);
}

async function read() {
  const r = record();
  if (!r?.vaults?.every((v) => v.auto)) return console.log("nothing deployed yet: node auto.mjs --deploy");
  const d = deployment();
  for (const v of r.vaults) {
    const auto = await client(d, v.auto);
    const [count, batch] = await Promise.all([auto.count(), auto.batch()]);
    const { due, owners } = await payable(d, r, v, auto);
    console.log(`${v.symbol.padEnd(8)} ${v.auto}  ${count.result} standing order(s), ${due} due now (${owners.length} with the dollars)${batch.result ? `, ${batch.result.parts.length} bought and not handed out yet (${usd(batch.result.total)})` : ""}`);
  }
}

async function main() {
  const a = process.argv.slice(2);
  if (a.includes("--deploy")) return deploy(a.includes("--replace") ? a[a.indexOf("--replace") + 1] : null);
  if (a.includes("--add")) return add();
  if (a.includes("--run")) return run();
  if (a.includes("--demo")) return demo();
  return read();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
