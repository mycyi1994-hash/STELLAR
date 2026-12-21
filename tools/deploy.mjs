// Builds the contracts and deploys Orbit7 to Stellar testnet with the stellar CLI: market clock, three
// price relays (Coinbase NAV, Binance bStocks, Arbitrum), the price guard and the vault, priced in Circle's testnet USDC. It then posts the
// first prices, starts the index at 100 and seeds the LP pool with USDC bought on the Stellar DEX.
// Writes deployments/testnet.json.
//
//   node deploy.mjs [--admin <identity>] [--lp <USDC>] [--keep-feeds] [--keep-guard] [--new-backup]
//                   [--relayer-primary <identity>] [--relayer-backup <identity>] [--relayer-check <identity>]
//                   [--hand-over-primary <G...>] [--hand-over-backup <G...>] [--hand-over-check <G...>]
//                   [--wait-live <minutes>]
//
// One key per relay. The guard pins a relayer for each relay and refuses three that are not all
// different, so two agreeing sources are always two keys. Each relay's pin is its relayer after
// this run: the --hand-over-<relay> address if given, else the relay's current relayer (kept
// relays) or the --relayer-<relay> identity that deploys it (new relays; defaults orbit7-relayer,
// orbit7-relayer-backup, orbit7-relayer-check; --relayer is the same as --relayer-primary).
//
// --keep-feeds reuses the clock and the relays of the current deployments/testnet.json and deploys
// a new guard and vault on top of them. A relay the record lacks (the Binance backup, added later)
// is deployed with --relayer-backup and given its first prices. --new-backup does the same for a
// recorded Binance relay: a new one replaces it, so its source() states the median rule
// (tools/binance.mjs) that relay.mjs and verify.mjs then apply.
//
// --hand-over-<relay> rotates that relay to another relayer address (its admin's set_relayer), so a
// relayer whose key lives elsewhere (a GitHub Actions secret: RELAYER_SECRET, RELAYER_BACKUP_SECRET,
// RELAYER_CHECK_SECRET) takes over without its secret ever coming here, and the new guard pins that
// address. For the live relays, with the relayer workflow running:
//
//   node deploy.mjs --keep-feeds --hand-over-primary G... --hand-over-backup G... --hand-over-check G...
//
// Rotating a kept relay ends its vote in every guard that pinned the old key (the previous guard
// and vault, and any other guard on these relays), so do anything that needs those first. After the
// hand-over, the LP deposit waits (--wait-live, default 20 minutes) for each relay to be posted by
// its new key, that is for the relayer workflow's three jobs to run with the three secrets: restart
// the workflow if its current run started before the hand-over. If prices are not live in time (the
// market is closed, or the new relays still have to be pushed in deployments/testnet.json), it
// prints the deposit to run later.
//
// --keep-guard (with --keep-feeds) also keeps the guard of the record: only the vault is new. For a
// vault change that leaves the price rules alone. It does not combine with a hand-over.
//
// Identities are stellar CLI keys; missing ones are generated and funded by Friendbot. Their
// secrets stay in the CLI's keystore and are handed to scripts through the environment only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { SOURCES, SYMBOLS } from "./feeds.mjs";
import { buyUsdc, client, send } from "./stellar.mjs";
import { BINANCE_NAME, binanceMode, readBinance } from "./binance.mjs";

const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const G = /^G[A-Z2-7]{55}$/;
const ADMIN = arg("admin", "orbit7-admin");
const ROLES = ["primary", "backup", "check"];
// Local identities that deploy and first post new relays.
const LOCAL = {
  primary: arg("relayer-primary", arg("relayer", "orbit7-relayer")),
  backup: arg("relayer-backup", "orbit7-relayer-backup"),
  check: arg("relayer-check", "orbit7-relayer-check"),
};
const LP = Number(arg("lp", "20000"));
const WAIT_LIVE = Number(arg("wait-live", "20"));
const KEEP = process.argv.includes("--keep-feeds");
const KEEP_GUARD = process.argv.includes("--keep-guard");
const NEW_BACKUP = process.argv.includes("--new-backup");
if (NEW_BACKUP && (!KEEP || KEEP_GUARD)) throw new Error("--new-backup goes with --keep-feeds and a new guard");
if (KEEP_GUARD && !KEEP) throw new Error("--keep-guard goes with --keep-feeds");
if (arg("hand-over"))
  throw new Error("--hand-over gave all three relays one key, which the guard no longer pins: use --hand-over-primary, --hand-over-backup and --hand-over-check");
const HAND_OVER = Object.fromEntries(ROLES.map((r) => [r, arg(`hand-over-${r}`)]).filter(([, a]) => a));
for (const [r, a] of Object.entries(HAND_OVER)) if (!G.test(a)) throw new Error(`--hand-over-${r} takes a G... address`);
// The kept guard pins the keys it was deployed with: handing a relay over would stop its prices.
if (KEEP_GUARD && Object.keys(HAND_OVER).length) throw new Error("--keep-guard keeps the old pins: it does not combine with a hand-over");
const NET = ["--network", "testnet"];
const root = new URL("..", import.meta.url).pathname;
const out = new URL("../deployments/testnet.json", import.meta.url);
const net = { rpcUrl: "https://soroban-testnet.stellar.org", passphrase: "Test SDF Network ; September 2015" };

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

// Unoptimized, as `npm run build:deployed` rebuilds the market contracts, so `npm run verify` can
// match the deployed code. (A CLI with `additional-libs` optimizes by default.)
console.log("building contracts");
stellar(["contract", "build", "--locked", "--optimize=false"], { stdio: ["ignore", "ignore", "inherit"] });
const admin = identity(ADMIN);
let clock, indexRelay, backupRelay, checkRelay, kept;
// Each relay's relayer now (before any hand-over), and local identities that post first prices.
const current = {};
const firstPost = {};
const relay = (source, by) =>
  deploy("orbit7_oracle", ["--admin", admin, "--relayer", by, "--source", source, "--assets", JSON.stringify(SYMBOLS), "--max_move_bps", "3000"]);
if (KEEP) {
  if (!existsSync(out)) throw new Error("--keep-feeds needs an existing deployments/testnet.json");
  const old = JSON.parse(readFileSync(out, "utf8"));
  ({ clock, indexRelay, backupRelay, checkRelay } = old.contracts);
  if (KEEP_GUARD) {
    kept = { id: old.contracts.guard, cfg: old.guard };
    // The vault reads the verdict and the pricing sources in one call, which guards deployed before
    // it was added do not have: such a vault would fail every settle.
    if (typeof (await client(net, kept.id)).verdict_and_sources !== "function")
      throw new Error(`the kept guard ${kept.id} has no verdict_and_sources, which this vault calls: deploy a new guard (drop --keep-guard)`);
  }
  if (!backupRelay || NEW_BACKUP) {
    if (backupRelay) console.log(`replacing Binance relay ${backupRelay} (its rule: ${binanceMode((await (await client(net, backupRelay)).source()).result)})`);
    const local = identity(LOCAL.backup);
    backupRelay = relay(BINANCE_NAME, local);
    const secret = stellar(["keys", "secret", LOCAL.backup]);
    const c = await client(net, backupRelay, secret);
    const posts = (await readBinance(SYMBOLS)).map((r) => ({ asset: r.symbol, price: r.price, source_time: r.sourceTime, round: r.round }));
    console.log(`first Binance prices ${await send(await c.post({ posts }))}`);
  }
  const ids = { primary: indexRelay, backup: backupRelay, check: checkRelay };
  for (const r of ROLES) current[r] = (await (await client(net, ids[r])).relayer()).result;
  console.log(`keeping clock ${clock}, relays ${indexRelay} ${backupRelay} ${checkRelay}`);
} else {
  for (const r of ROLES) {
    current[r] = identity(LOCAL[r]);
    firstPost[r] = LOCAL[r];
  }
  clock = deploy("orbit7_clock");
  indexRelay = relay(SOURCES.index.name, current.primary);
  backupRelay = relay(BINANCE_NAME, current.backup);
  checkRelay = relay(SOURCES.check.name, current.check);
}
const relayIds = { primary: indexRelay, backup: backupRelay, check: checkRelay };
// What the guard pins: each relay's relayer once the hand-overs below are done.
const relayers = Object.fromEntries(ROLES.map((r) => [r, HAND_OVER[r] ?? current[r]]));
console.log(`admin   ${admin}`);
for (const r of ROLES) console.log(`${r.padEnd(7)} relayer ${relayers[r]}${HAND_OVER[r] && HAND_OVER[r] !== current[r] ? ` (handed over from ${current[r]})` : ""}`);
if (!kept && new Set(ROLES.map((r) => relayers[r])).size !== 3)
  throw new Error(
    "the guard pins one key per relay and refuses two relays on one key: give each relay its own relayer " +
      "(--hand-over-primary/--hand-over-backup/--hand-over-check for kept relays, --relayer-primary/--relayer-backup/--relayer-check for new ones)",
  );

// Two of three sources must agree within 1%. Replayed over 10 Aug to 18 Dec 2026, the rule would have
// held 0.02% of regular-hours minutes and 0.34% of the rest; at 3% it would have held 0% and 0.09%,
// and let one wrong source move a two-vote price three times as far. The oldest last Binance trade
// across the seven stocks from 30 Nov to 12 Dec was 40 minutes, so backup_max_age is an hour.
//
// The Coinbase NAV round may be at most primary_max_age old: 26 hours, its 24-hour heartbeat and two
// hours for a late one. Over the same replay it was never more than 23.7 hours old in regular hours.
//
// The check source (Chainlink on Arbitrum, 0.5% deviation, 24 h heartbeat) votes only in regular
// hours, with a round at most check_max_age old: 26 hours, the heartbeat and two hours for a late
// one. Over the same window its newest round was never more than 23.0 hours old in regular hours
// (the heartbeat also runs over weekends), so a tighter limit than the 48 hours used before costs no
// vote while the feed works, and a stopped feed stops voting a day sooner. Because that heartbeat
// re-stamps the last close with a fresh time, the guard also requires a check round set since the
// day's 09:30 open (from the redeploy on). Over the same window the check then still voted for all
// seven stocks in 96.0% of regular-hours minutes (each stock 97.7% or more).
//
// The guard also pins each relay's relayer (three different keys) and the relays' 30% move limit (a
// relay whose admin rotates either loses its vote, so the source can never be swapped), and checks
// that USDC is within 2% of $1 on Reflector's SEP-40 oracle (external exchanges, testnet), which
// updates every 5 minutes.
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const guardCfg = kept?.cfg ?? {
  clock,
  primary: indexRelay,
  backup: backupRelay,
  check: checkRelay,
  max_gap_bps: 100,
  max_age: 300,
  primary_max_age: 93600,
  backup_max_age: 3600,
  check_max_age: 93600,
  pins: {
    Pinned: {
      primary_relayer: relayers.primary,
      backup_relayer: relayers.backup,
      check_relayer: relayers.check,
      max_move_bps: 3000,
    },
  },
  dollar: { Checked: { oracle: REFLECTOR, asset: "USDC", max_depeg_bps: 200, max_age: 3600 } },
};
const guard = kept?.id ?? deploy("orbit7_guard", ["--cfg", JSON.stringify(guardCfg)]);
if (kept) console.log(`keeping guard ${guard}`);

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
  rpcUrl: net.rpcUrl,
  passphrase: net.passphrase,
  deployedAt: new Date().toISOString(),
  eventsFrom,
  admin,
  // The primary relay's relayer, kept under its old name for readers of one relayer.
  relayer: relayers.primary,
  relayers,
  usdc: { code: USDC.code, issuer: USDC.issuer },
  contracts: { usd: USDC.contract, clock, indexRelay, backupRelay, checkRelay, guard, vault },
  guard: guardCfg,
  config: cfg,
};
writeFileSync(out, JSON.stringify(d, null, 2) + "\n");

if (!KEEP) {
  // New relays: each local identity posts its own relay's first prices.
  for (const r of ROLES) {
    console.log(`posting the first ${r} prices`);
    const secret = stellar(["keys", "secret", firstPost[r]]);
    execFileSync("node", ["relay.mjs"], {
      cwd: new URL(".", import.meta.url).pathname,
      stdio: "inherit",
      env: { ...process.env, RELAYER_SECRET: secret, RELAY_SOURCE: r },
    });
  }
}

for (const r of ROLES) {
  if (!HAND_OVER[r] || HAND_OVER[r] === current[r]) continue;
  console.log(`handing the ${r} relay over to ${HAND_OVER[r]}`);
  invoke(relayIds[r], ADMIN, "set_relayer", ["--relayer", HAND_OVER[r]]);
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
// A deposit needs every price live through the new guard, which needs each relay posted by its
// pinned key.
const reader = await client(net, vault);
const deadline = Date.now() + WAIT_LIVE * 60_000;
let live = false;
for (;;) {
  const n = (await reader.nav_info()).result;
  live = n.live;
  if (live || Date.now() > deadline) break;
  console.log(`waiting for live prices (blocked by ${n.blocked_by}; each relay must be posted by its own pinned key)`);
  await new Promise((res) => setTimeout(res, 20_000));
}
const deposit = ["lp_deposit", "--user", admin, "--usd_in", String(BigInt(LP) * 10_000_000n)];
if (live) {
  console.log(`seeding the pool with ${LP} USDC`);
  invoke(vault, ADMIN, deposit[0], deposit.slice(1));
} else {
  console.log(
    `prices are not live after ${WAIT_LIVE} min (market closed, or the relays are not yet posted by their pinned keys). Seed the pool later:\n` +
      `  stellar contract invoke --id ${vault} --source ${ADMIN} --network testnet -- ${deposit.join(" ")}`,
  );
}
console.log(`done: ${out.pathname}`);
