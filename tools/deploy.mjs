// Builds the contracts and deploys a complete Orbit7 to Stellar testnet with the stellar CLI:
// test dollar, market clock, two price relays and the vault. It then posts the first prices,
// starts the index at 100 and seeds the LP pool. Writes deployments/testnet.json.
//
//   node deploy.mjs [--admin <identity>] [--relayer <identity>] [--lp <tUSD>]
//
// Identities are stellar CLI keys; missing ones are generated and funded by Friendbot. Their
// secrets stay in the CLI's keystore and are handed to the relayer through the environment only.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { SOURCES, SYMBOLS } from "./feeds.mjs";

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const ADMIN = arg("admin", "orbit7-admin");
const RELAYER = arg("relayer", "orbit7-relayer");
const LP = BigInt(arg("lp", "50000")) * 10_000_000n;
const NET = ["--network", "testnet"];
const root = new URL("..", import.meta.url).pathname;
const out = new URL("../deployments/testnet.json", import.meta.url);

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
const relayer = identity(RELAYER);
console.log(`admin   ${admin}\nrelayer ${relayer}`);

const assets = JSON.stringify(SYMBOLS);
const usd = deploy("orbit7_test_usd", ["--admin", admin, "--drip_amount", "10000000000", "--drip_interval", "86400"]);
const clock = deploy("orbit7_clock");
const relay = (source) =>
  deploy("orbit7_oracle", ["--admin", admin, "--relayer", relayer, "--source", source, "--assets", assets, "--max_move_bps", "3000"]);
const indexRelay = relay(SOURCES.index.name);
const checkRelay = relay(SOURCES.check.name);

// The price guard's limits come from data/gap-history.json (npm run gap): over two weeks the two
// sources differed by at most 0.59% in 99% of regular-hours minutes and the check price was never
// more than 23 hours old during feed hours.
const cfg = {
  admin,
  usd,
  clock,
  relay: indexRelay,
  check_relay: checkRelay,
  components: SYMBOLS,
  launch_nav: "10000000000",
  fee_bps: 30,
  max_check_age: 300,
  check_max_age: 172800,
  max_gap_bps: 300,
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
  contracts: { usd, clock, indexRelay, checkRelay, vault },
  config: cfg,
};
writeFileSync(out, JSON.stringify(d, null, 2) + "\n");

console.log("posting the first prices");
const secret = stellar(["keys", "secret", RELAYER]);
execFileSync("node", ["relay.mjs"], { cwd: new URL(".", import.meta.url).pathname, stdio: "inherit", env: { ...process.env, RELAYER_SECRET: secret } });

console.log("starting the index and seeding the pool");
invoke(vault, ADMIN, "start");
invoke(usd, ADMIN, "mint", ["--to", admin, "--amount", LP.toString()]);
invoke(vault, ADMIN, "lp_deposit", ["--user", admin, "--usd_in", LP.toString()]);
console.log(`done: ${out.pathname}`);
