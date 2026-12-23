// AutoBuy on testnet: standing orders to buy one of our baskets, a fixed amount every so often
// (contracts/auto).
//
//   node auto.mjs                 read: the deployment, and each vault's standing orders
//   node auto.mjs --deploy        build, upload and deploy over sMAG7's vault and the baskets' vaults,
//                                 as the CLI identity `orbit7-admin`
//   node auto.mjs --deploy --replace "why"   the same, in place of the one deployed: that one is
//                                 kept in the file under `previous` with the reason
//   node auto.mjs --run           what anyone may do, and nobody has to sign for: hand out the buys
//                                 that have filled, and make the buys that are due. Uses a new
//                                 testnet account that Friendbot funds, so it needs no key.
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

const json = (f) => JSON.parse(readFileSync(join(root, "deployments", f), "utf8"));
const record = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
const save = (r) => writeFileSync(FILE, JSON.stringify(r, null, 1) + "\n");
const stellar = (args) => execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const NET = ["--source", "orbit7-admin", "--network", "testnet"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (v) => `$${(Number(v) / 1e7).toFixed(2)}`;
/** How long an allowance is asked to last, in ledgers: about four months, under what the network keeps an entry. */
const ALLOW_LEDGERS = 2_000_000;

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

/** The vaults a standing order may name: sMAG7's, and every basket's. */
export const baskets = (d, products) => [
  { symbol: "sMAG7", vault: d.contracts.vault },
  ...products.products.filter((p) => p.components.length > 1).map((p) => ({ symbol: p.symbol, vault: p.vault })),
];

async function deploy(why) {
  const old = record();
  if (old?.auto && !why) throw new Error(`already deployed: ${old.auto} (to put another in its place: --replace "why")`);
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: root, encoding: "utf8" }).trim();
  if (dirty) throw new Error("commit the contracts first: the file records the commit the binary was built from");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const d = deployment();
  const vaults = baskets(d, json("products-testnet.json"));
  stellar(["contract", "build", "--locked", "--optimize=false", "--package", "orbit7-auto"]);
  const wasm = stellar(["contract", "upload", "--wasm", "target/wasm32v1-none/release/orbit7_auto.wasm", ...NET]);
  const auto = stellar(["contract", "deploy", "--wasm-hash", wasm, ...NET, "--",
    "--usd", d.contracts.usd, "--vaults", JSON.stringify(vaults.map((v) => v.vault)), "--busy_bps", String(BUSY_BPS)]);
  const { previous = [], ...was } = old ?? {};
  save({ network: "testnet", commit, wasm, auto, usd: d.contracts.usd, busy_bps: BUSY_BPS, vaults, deployedAt: new Date().toISOString(), ...(old?.auto ? { previous: [{ ...was, retired: why }, ...previous] } : {}) });
  console.log(`AutoBuy ${auto}\n${FILE}`);
}

/**
 * One pass over every vault, as anyone may make it: hand out what has filled, fill our own order
 * if its price has arrived, and make the buys that are due. Returns what it did, one line each.
 */
export async function pass(d, r, secret, log = () => {}) {
  const auto = await client(d, r.auto, secret);
  const did = [];
  const one = async (v) => {
    const vault = await client(d, v.vault, secret);
    if ((await auto.batch({ vault: v.vault })).result) {
      if ((await vault.order({ user: r.auto })).result) {
        // The buys' order is still open: when its price has arrived, anyone fills it.
        if ((await vault.order_ready({ user: r.auto })).result) await send(await vault.settle({ max: 10 })).catch((e) => log(`${v.symbol}: fill failed: ${String(e.message ?? e).split("\n")[0]}`));
        if ((await vault.order({ user: r.auto })).result) return log(`${v.symbol}: the buys' order is waiting for its price`);
      }
      const tx = await auto.settle({ vault: v.vault });
      const shares = tx.result;
      did.push({ vault: v.symbol, did: "settle", shares: String(shares), tx: await send(tx) });
      log(`${v.symbol}: handed out ${(Number(shares) / 1e7).toFixed(4)} ${v.symbol}  ${explorer(did.at(-1).tx)}`);
    }
    const ready = (await auto.ready({ vault: v.vault })).result;
    if (!ready) return log(`${v.symbol}: nothing due`);
    const tx = await auto.run({ vault: v.vault });
    if (!tx.result) return log(`${v.symbol}: nothing could be paid for`);
    did.push({ vault: v.symbol, did: "run", buys: Number(tx.result), tx: await send(tx) });
    log(`${v.symbol}: ${tx.result} buy(s) made together  ${explorer(did.at(-1).tx)}`);
  };
  // One vault's trouble does not hold up the others.
  for (const v of r.vaults) await one(v).catch((e) => log(`${v.symbol}: ${String(e.message ?? e).split("\n")[0]}`));
  return did;
}

async function run() {
  const r = record();
  if (!r?.auto) throw new Error("nothing deployed yet: node auto.mjs --deploy");
  const d = deployment();
  // Anyone may: an account made for this pass, funded by Friendbot.
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  const did = await pass(d, r, kp.secret(), console.log);
  console.log(did.length ? `${did.length} transaction(s) by ${kp.publicKey()}` : "nothing to do");
}

async function demo() {
  const r = record();
  if (!r?.auto) throw new Error("nothing deployed yet: node auto.mjs --deploy");
  const d = deployment();
  mkdirSync(KEYS, { recursive: true });
  const kp = Keypair.random();
  const me = kp.publicKey();
  writeFileSync(join(KEYS, `${me}.json`), JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await friendbot(me);
  await buyUsdc(d, kp, 40);
  const auto = await client(d, r.auto, kp.secret());
  const v = r.vaults.find((x) => x.symbol === "sCLOUD3") ?? r.vaults[0];
  const run = { account: me, at: new Date().toISOString(), vault: v.symbol };
  const note = (k, x) => { run[k] = x; r.demo = run; save(r); };

  // $10 every hour, three times, at any price: one signature, which also sets the allowance.
  note("start", await send(await auto.start({ owner: me, vault: v.vault, usd: 10n * D, every: 3600n, runs: 3, max_nav: 0n, until: await until(d) })));
  const dollars = await client(d, r.usd);
  note("allowance", String((await dollars.allowance({ from: me, spender: r.auto })).result));
  console.log(`start   $10 of ${v.symbol} every hour, 3 times; allowance ${usd(run.allowance)}  ${explorer(run.start)}`);

  // From here the owner signs nothing: another account makes the pass.
  const keeper = Keypair.random();
  await friendbot(keeper.publicKey());
  run.keeper = keeper.publicKey();
  const did = [];
  for (let i = 0; i < 40 && !did.some((x) => x.did === "settle"); i++) {
    did.push(...(await pass(d, r, keeper.secret(), (s) => console.log("pass    " + s))));
    if (!did.some((x) => x.did === "settle")) await sleep(8000);
  }
  note("passes", did);
  const plan = (await auto.plan({ owner: me, vault: v.vault })).result;
  const held = (await (await client(d, v.vault)).balance({ id: me })).result;
  note("after", { runs: plan.runs, left: plan.left, spent: String(plan.spent), bought: String(plan.bought), held: String(held), next: Number(plan.next) });
  console.log(`bought  ${(Number(plan.bought) / 1e7).toFixed(4)} ${v.symbol} for ${usd(plan.spent)}; ${plan.left} buys left, the next at ${new Date(Number(plan.next) * 1000).toISOString()}`);

  note("stop", await send(await auto.stop({ owner: me, vault: v.vault, until: await until(d) })));
  note("allowanceAfter", String((await dollars.allowance({ from: me, spender: r.auto })).result));
  console.log(`stop    allowance ${usd(run.allowanceAfter)}  ${explorer(run.stop)}\n${FILE}`);
}

async function read() {
  const r = record();
  if (!r?.auto) return console.log("nothing deployed yet: node auto.mjs --deploy");
  const d = deployment();
  const auto = await client(d, r.auto);
  console.log(`AutoBuy ${r.auto}`);
  for (const v of r.vaults) {
    const [plans, ready, batch] = await Promise.all([auto.plans({ vault: v.vault }), auto.ready({ vault: v.vault }), auto.batch({ vault: v.vault })]);
    console.log(`  ${v.symbol.padEnd(8)} ${plans.result.length} standing order(s), ${ready.result} due now${batch.result ? `, ${batch.result.parts.length} bought and not handed out yet (${usd(batch.result.total)})` : ""}`);
  }
}

async function main() {
  const a = process.argv.slice(2);
  if (a.includes("--deploy")) return deploy(a.includes("--replace") ? a[a.indexOf("--replace") + 1] : null);
  if (a.includes("--run")) return run();
  if (a.includes("--demo")) return demo();
  return read();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
