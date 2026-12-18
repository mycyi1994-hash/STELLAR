// Builds the contracts and deploys Orbit7 to Stellar testnet with the stellar CLI: market clock, two
// price relays, the price guard and the vault, priced in Circle's testnet USDC. It then posts the
// first prices, starts the index at 100 and seeds the LP pool with USDC bought on the Stellar DEX.
// Writes deployments/testnet.json.
//
//   node deploy.mjs [--admin <identity>] [--relayer <identity>] [--lp <USDC>] [--keep-feeds]
//                   [--hand-over <G... address>]
//
// --keep-feeds reuses the clock and both relays of the current deployments/testnet.json, so the
// running relayer carries on, and deploys a new guard and vault on top of them.
//
// --hand-over rotates both new relays to another relayer address once the first prices are posted,
// so a relayer whose key lives elsewhere (the GitHub Actions secret) takes over without its secret
// ever coming here.
//
// Identities are stellar CLI keys; missing ones are generated and funded by Friendbot. Their
// secrets stay in the CLI's keystore and are handed to scripts through the environment only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { buyUsdc } from "./stellar.mjs";

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const ADMIN = arg("admin", "orbit7-admin");
const RELAYER = arg("relayer", "orbit7-relayer");
const LP = Number(arg("lp", "20000"));
const KEEP = process.argv.includes("--keep-feeds");
const HAND_OVER = arg("hand-over");
if (HAND_OVER && !/^G[A-Z2-7]{55}$/.test(HAND_OVER)) throw new Error("--hand-over takes a G... address");
if (HAND_OVER && KEEP) throw new Error("--hand-over rotates new relays; it does not combine with --keep-feeds");
// The guard pins the relayer it is deployed with, so a hand-over after this point would stop every
// price. To hand new relays over, deploy them with --hand-over, then run again with --keep-feeds.
const NET = ["--network", "testnet"];
const root = new URL("..", import.meta.url).pathname;
const out = new URL("../deployments/testnet.json", import.meta.url);

// Circle's USDC on Stellar testnet and its Stellar Asset Contract.
const USDC = {
  code: "USDC",
  issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  contract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
};

const stellar = (args, opts = {}) =>
  (execFileSync("stellar", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...opts }) ?? "").trim();

function identity(name) {
  try {
    return stellar(["keys", "address", name], { stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    stellar(["keys", "generate", name, ...NET, "--fund"]);
    return stellar(["keys", "address", name]);
  }
}

// The app reads its activity from events; none of this deployment's are older than this ledger.
const eventsFrom = Number(
  (await (await fetch("https://soroban-testnet.stellar.org", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
  })).json()).result.sequence,
);

function deploy(wasm, ctor = []) {
  const id = stellar(["contract", "deploy", "--wasm", `target/wasm32v1-none/release/${wasm}.wasm`, "--source", ADMIN, ...NET, "--", ...ctor]);
  console.log(`${wasm.padEnd(16)} ${id}`);
  return id;
}

const invoke = (id, source, fn, args = []) => stellar(["contract", "invoke", "--id", id, "--source", source, ...NET, "--", fn, ...args]);

console.log("building contracts");
stellar(["contract", "build"], { stdio: ["ignore", "ignore", "inherit"] });
const admin = identity(ADMIN);
let clock, indexRelay, checkRelay, relayer;
if (KEEP) {
  if (!existsSync(out)) throw new Error("--keep-feeds needs an existing deployments/testnet.json");
  const old = JSON.parse(readFileSync(out, "utf8"));
  ({ clock, indexRelay, checkRelay } = old.contracts);
  relayer = old.relayer;
  console.log(`keeping clock ${clock}, relays ${indexRelay} ${checkRelay}`);
} else {
  relayer = identity(RELAYER);
  const assets = JSON.stringify(SYMBOLS);
  clock = deploy("orbit7_clock");
  const relay = (source) =>
    deploy("orbit7_oracle", ["--admin", admin, "--relayer", relayer, "--source", source, "--assets", assets, "--max_move_bps", "3000"]);
  indexRelay = relay(SOURCES.index.name);
  checkRelay = relay(SOURCES.check.name);
}
console.log(`admin   ${admin}\nrelayer ${relayer}`);

// The guard's limits come from data/gap-history.json (npm run gap): over two weeks the two sources
// differed by at most 0.59% in 99% of regular-hours minutes and the check price was never more than
// 23 hours old during feed hours.
//
// The guard also pins the relayer and the relays' 30% move limit (a relay admin who rotates either
// stops every price instead of swapping the source), and checks that USDC is within 2% of $1 on
// Reflector's SEP-40 oracle (external exchanges, testnet), which updates every 5 minutes.
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const guardCfg = {
  clock,
  primary: indexRelay,
  check: checkRelay,
  max_gap_bps: 300,
  // Outside regular hours the Arbitrum feed holds the 16:00 price while Base keeps trading. Over
  // 30 Nov to 12 Dec, an 8% limit would have held 0.52% of those minutes (3% held 10.5%).
  off_hours_gap_bps: 800,
  max_age: 300,
  check_max_age: 172800,
  pins: { Pinned: { relayer, max_move_bps: 3000 } },
  dollar: { Checked: { oracle: REFLECTOR, asset: "USDC", max_depeg_bps: 200, max_age: 3600 } },
};
const guard = deploy("orbit7_guard", ["--cfg", JSON.stringify(guardCfg)]);

const cfg = {
  admin,
  usd: USDC.contract,
  guard,
  components: SYMBOLS,
  launch_nav: "10000000000",
  fee_bps: 30,
  fill_delay: 20,
  max_trade: "10000000000",
  cap_bps: 8000,
  rebalance_interval: 2592000,
};
const vault = deploy("orbit7_index", ["--cfg", JSON.stringify(cfg)]);

const d = {
  network: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  deployedAt: new Date().toISOString(),
  eventsFrom,
  admin,
  relayer,
  usdc: { code: USDC.code, issuer: USDC.issuer },
  contracts: { usd: USDC.contract, clock, indexRelay, checkRelay, guard, vault },
  guard: guardCfg,
  config: cfg,
};
writeFileSync(out, JSON.stringify(d, null, 2) + "\n");

if (!KEEP) {
  console.log("posting the first prices");
  const secret = stellar(["keys", "secret", RELAYER]);
  execFileSync("node", ["relay.mjs"], { cwd: new URL(".", import.meta.url).pathname, stdio: "inherit", env: { ...process.env, RELAYER_SECRET: secret } });
}

console.log("starting the index");
invoke(vault, ADMIN, "start");
// USDC the admin already holds (for example withdrawn from a retired vault) seeds the pool first;
// only the rest is bought on the Stellar DEX.
const held = Number(
  ((await (await fetch(`https://horizon-testnet.stellar.org/accounts/${admin}`)).json()).balances ?? []).find(
    (b) => b.asset_code === USDC.code && b.asset_issuer === USDC.issuer,
  )?.balance ?? 0,
);
const short = Math.ceil(LP - held);
if (short > 0) {
  console.log(`buying ${short} USDC on the Stellar DEX`);
  await buyUsdc(d, Keypair.fromSecret(stellar(["keys", "secret", ADMIN])), short);
}
console.log(`seeding the pool with ${LP} USDC`);
invoke(vault, ADMIN, "lp_deposit", ["--user", admin, "--usd_in", String(BigInt(LP) * 10_000_000n)]);
if (HAND_OVER) {
  console.log(`handing both relays over to ${HAND_OVER}`);
  for (const id of [indexRelay, checkRelay]) invoke(id, ADMIN, "set_relayer", ["--relayer", HAND_OVER]);
  d.relayer = HAND_OVER;
  writeFileSync(out, JSON.stringify(d, null, 2) + "\n");
}
console.log(`done: ${out.pathname}`);
